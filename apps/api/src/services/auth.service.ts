import bcrypt from 'bcrypt';
import { randomBytes } from 'crypto';
import { prisma } from '../lib/prisma';
import { signAccessToken, signRefreshToken, verifyRefreshToken } from '../lib/jwt';
import type { OAuthInput } from '../schemas/auth.schemas';
import { verifyIdToken, type OAuthIdentity } from '../lib/oauth';
import { checkAchievements } from './achievement.service';
import { syncSubscription, type SubscriptionView } from './billing.service';
import { claimReverseTrial } from './trial.service';
import { attachReferral, recordDevice } from './referral.service';
import { TRIAL_DAYS, addDays, giftEligible, isComplimentary } from '../lib/plans';
import { marketForTimezone, validTimezone } from '../lib/pricing';

function sanitizeUser(user: {
  id: string;
  email: string;
  username: string;
  displayName: string;
  level: number;
  xp: number;
  xpToNextLevel: number;
  gold: number;
  hp: number;
  maxHp: number;
  strength: number;
  intelligence: number;
  charisma: number;
  avatarConfig: unknown;
  avatarUrl?: string | null;
  timezone: string;
  currency: string;
  language: string;
  relationshipStatus: string;
  onboardingCompleted: boolean;
  birthDate: Date | null;
  currentStreak: number;
  longestStreak: number;
  coliseoPlaylistUrl?: string | null;
  equippedHat?: string | null;
  equippedAura?: string | null;
  equippedFrame?: string | null;
  equippedTheme?: string | null;
  gender?: string | null;
  streakShieldDays?: number;
  createdAt: Date;
}) {
  return {
    id: user.id,
    email: user.email,
    username: user.username,
    displayName: user.displayName,
    level: user.level,
    xp: user.xp,
    xpToNextLevel: user.xpToNextLevel,
    gold: user.gold,
    hp: user.hp,
    maxHp: user.maxHp,
    strength: user.strength,
    intelligence: user.intelligence,
    charisma: user.charisma,
    avatarConfig: user.avatarConfig,
    avatarUrl: user.avatarUrl ?? null,
    timezone: user.timezone,
    currency: user.currency,
    language: user.language,
    relationshipStatus: user.relationshipStatus,
    onboardingCompleted: user.onboardingCompleted,
    birthDate: user.birthDate?.toISOString() ?? null,
    currentStreak: user.currentStreak,
    longestStreak: user.longestStreak,
    coliseoPlaylistUrl: user.coliseoPlaylistUrl ?? null,
    equippedHat: user.equippedHat ?? null,
    equippedAura: user.equippedAura ?? null,
    equippedFrame: user.equippedFrame ?? null,
    equippedTheme: user.equippedTheme ?? null,
    gender: user.gender ?? null,
    streakShieldDays: user.streakShieldDays ?? 0,
    createdAt: user.createdAt.toISOString(),
  };
}

/**
 * Sesiones: cada usuario tiene una «familia» (refreshTokenHash guarda su id, no
 * un hash por token). Todos sus dispositivos comparten la familia, así iniciar
 * sesión en el móvil no cierra la del ordenador. Cerrar sesión la borra y
 * revoca todos los tokens. Los tokens antiguos (hash bcrypt, sin fid) se
 * aceptan una vez y se migran.
 */
const FAMILY_PREFIX = 'fam_';
const isFamily = (v: string | null | undefined): v is string => Boolean(v?.startsWith(FAMILY_PREFIX));

async function issueSession(user: { id: string; email: string; refreshTokenHash: string | null }) {
  const fid = isFamily(user.refreshTokenHash) ? user.refreshTokenHash : FAMILY_PREFIX + randomBytes(18).toString('base64url');
  await prisma.user.update({ where: { id: user.id }, data: { refreshTokenHash: fid, lastLoginAt: new Date() } });
  const payload = { userId: user.id, email: user.email };
  return { accessToken: signAccessToken(payload), refreshToken: signRefreshToken({ ...payload, fid }) };
}

/** Usuario libre a partir del email o el nombre: 3–20 letras, números o _. */
async function uniqueUsername(seed: string) {
  const base = (seed.normalize('NFD').replace(/[^a-zA-Z0-9_]/g, '').slice(0, 14) || 'heroe').padEnd(3, '0');
  for (let i = 0; i < 20; i++) {
    const candidate = i === 0 ? base : `${base}${Math.floor(1000 + Math.random() * 9000)}`;
    if (!await prisma.user.findUnique({ where: { username: candidate }, select: { id: true } })) return candidate;
  }
  return `heroe${randomBytes(5).toString('hex')}`;
}

/** Lo que el navegador cuenta de la persona al registrarse: su zona horaria y el idioma de la portada. */
type SignupLocale = Pick<OAuthInput, 'timezone' | 'language'>;

/**
 * Busca la cuenta por el id estable de Google; si no existe, la enlaza por
 * email verificado (cuentas antiguas con contraseña) o crea una nueva. Las
 * cuentas nuevas empiezan sin onboarding y la app las lleva a completarlo.
 * Solo una cuenta nueva toma la zona, el idioma y el mercado de precios del navegador.
 */
async function findOrCreateUser(identity: OAuthIdentity, displayName?: string, referredBy?: string, deviceId?: string | null, locale: SignupLocale = {}) {
  const bySub = await prisma.user.findFirst({ where: { googleSub: identity.sub } });
  if (bySub) return bySub;

  if (!identity.email || !identity.emailVerified) throw new Error('OAUTH_EMAIL_UNVERIFIED');

  const byEmail = await prisma.user.findUnique({ where: { email: identity.email } });
  if (byEmail) {
    return prisma.user.update({ where: { id: byEmail.id }, data: { googleSub: identity.sub } });
  }

  const name = (identity.name ?? displayName ?? '').trim().slice(0, 50);
  // Prueba inversa: 7 días de Pro sin medio de pago; al vencer pasa sola a Lite
  // (billing.service syncSubscription). Un correo que ya tuvo prueba nace en Lite.
  const now = new Date();
  const trial = await claimReverseTrial(identity.email).catch((error) => {
    console.error('[AUTH_REVERSE_TRIAL_ERROR]', identity.email, error);
    return false;
  });
  // Zona del dispositivo (si es válida) y su mercado: Colombia paga en pesos; el resto del mundo, la lista en dólares.
  const timezone = validTimezone(locale.timezone);
  const user = await prisma.user.create({
    data: {
      email: identity.email,
      username: await uniqueUsername(identity.email.split('@')[0]),
      displayName: name.length >= 2 ? name : 'Héroe',
      googleSub: identity.sub,
      subscriptionStatus: trial ? 'trialing' : 'lite',
      trialEndsAt: trial ? addDays(now, TRIAL_DAYS) : now,
      ...(timezone ? { timezone } : {}),
      ...(locale.language ? { language: locale.language } : {}),
      market: marketForTimezone(timezone),
      avatarConfig: {
        bodyType: 'male', hairStyle: 'short', hairColor: '#4a3728', skinColor: '#c68642',
        shirtColor: '#4d96ff', pants: '#37474f', accessory: 'none', expression: 'normal', pet: null,
      },
    },
  });
  checkAchievements(user.id, 'user_registered', { currentStreak: 0 }).catch(() => {});
  // Invitación (T9): la cuenta nueva queda ligada a quien la invitó. Un fallo no impide entrar.
  if (referredBy) await attachReferral(user.id, referredBy, deviceId).catch((error) => console.error('[AUTH_REFERRAL_ERROR]', user.id, error));
  return user;
}

/**
 * Revisión del plan en cada inicio de sesión (y al reabrir la app, que renueva
 * la sesión): si la prueba o el mes vencieron, cobra con la tarjeta guardada o
 * pasa la cuenta a Lite. Un fallo de pagos nunca impide entrar.
 */
/**
 * Regalo único: 7 días de Pro sin tarjeta a la cuenta Lite que nunca probó Pro ni pagó
 * (cuentas anteriores a la prueba inversa). La fila de used_trials lo hace de una sola vez;
 * una cuenta con el regalo reservado (giftAvailable) lo activa aunque la fila ya exista.
 */
export async function giftTrialToLite(userId: string): Promise<void> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { email: true, subscriptionStatus: true, currentPeriodEnd: true, paymentSourceId: true, onboardingCompleted: true, compPro: true, giftAvailable: true },
  });
  if (!user) return;
  const complimentary = isComplimentary(user);
  // Las reglas baratas van antes: la consulta de cobros solo corre para quien aún puede recibir el regalo.
  if (!user.onboardingCompleted || user.subscriptionStatus !== 'lite' || user.currentPeriodEnd || user.paymentSourceId || complimentary) return;
  const paidBefore = Boolean(await prisma.subscriptionPayment.findFirst({ where: { userId, status: 'APPROVED' }, select: { id: true } }));
  if (!giftEligible({ ...user, complimentary }, paidBefore)) return;
  if (!(await claimReverseTrial(user.email)) && !user.giftAvailable) return;
  // Se activa al volver a entrar: desde ahora corren los 7 días y la respuesta ya lleva giftTrial (bienvenida).
  // Solo desde Lite: dos peticiones a la vez (refresh y /auth/me) no lo activan dos veces.
  await prisma.user.updateMany({
    where: { id: userId, subscriptionStatus: 'lite' },
    data: { subscriptionStatus: 'trialing', trialEndsAt: addDays(new Date(), TRIAL_DAYS), liteSince: null, giftTrial: true, giftAvailable: false },
  });
}

async function checkSubscription(userId: string): Promise<SubscriptionView | null> {
  await giftTrialToLite(userId).catch((error) => console.error('[AUTH_TRIAL_GIFT_ERROR]', userId, error));
  return syncSubscription(userId).catch((error) => {
    console.error('[AUTH_SUBSCRIPTION_SYNC_ERROR]', userId, error);
    return null;
  });
}

/** Inicio de sesión único: Google. No hay contraseñas. */
export async function oauthSignIn(data: OAuthInput, deviceId?: string | null) {
  const identity = await verifyIdToken(data.provider, data.idToken);
  const user = await findOrCreateUser(identity, data.displayName, data.referredBy, deviceId, { timezone: data.timezone, language: data.language });
  await recordDevice(user.id, deviceId);

  const { reconcileUserActivityStreak } = await import('./xp.service');
  const reconciledStreak = await reconcileUserActivityStreak(user.id).catch((error) => {
    console.error('[AUTH_STREAK_RECONCILE_ERROR]', user.id, error);
    return user.currentStreak;
  });
  const userForResponse = reconciledStreak === user.currentStreak ? user : { ...user, currentStreak: reconciledStreak };

  const { accessToken, refreshToken } = await issueSession(user);
  checkAchievements(user.id, 'user_login', { currentStreak: userForResponse.currentStreak }).catch(() => {});
  const subscription = await checkSubscription(user.id);
  return { user: { ...sanitizeUser(userForResponse), subscription }, accessToken, refreshToken };
}

export async function refreshAccessToken(refreshToken: string, deviceId?: string | null) {
  let payload: { userId: string; email: string };
  try {
    payload = verifyRefreshToken(refreshToken);
  } catch {
    throw new Error('INVALID_REFRESH_TOKEN');
  }

  const user = await prisma.user.findUnique({ where: { id: payload.userId } });
  if (!user?.refreshTokenHash) throw new Error('INVALID_REFRESH_TOKEN');

  const valid = isFamily(user.refreshTokenHash)
    ? (payload as { fid?: string }).fid === user.refreshTokenHash
    : await bcrypt.compare(refreshToken, user.refreshTokenHash);
  if (!valid) throw new Error('INVALID_REFRESH_TOKEN');

  const { reconcileUserActivityStreak } = await import('./xp.service');
  const reconciledStreak = await reconcileUserActivityStreak(user.id);
  const userForResponse = reconciledStreak === user.currentStreak
    ? user
    : { ...user, currentStreak: reconciledStreak };

  // Renovación deslizante: cada refresh entrega un token nuevo de la misma familia.
  await recordDevice(user.id, deviceId);
  const { accessToken, refreshToken: nextRefreshToken } = await issueSession(user);
  const subscription = await checkSubscription(user.id);
  return { accessToken, refreshToken: nextRefreshToken, user: { ...sanitizeUser(userForResponse), subscription } };
}

/**
 * Quién tiene la sesión abierta en este navegador, a partir de la cookie de renovación,
 * sin renovarla (la cookie sigue siendo la de la web). La usa la página «Permitir» del
 * conector de Claude. Devuelve null si no hay sesión válida.
 */
export async function sessionUserFromRefreshToken(refreshToken: string | undefined): Promise<{ id: string; email: string; username: string } | null> {
  if (!refreshToken) return null;
  let payload: { userId: string; fid?: string };
  try {
    payload = verifyRefreshToken(refreshToken);
  } catch {
    return null;
  }
  const user = await prisma.user.findUnique({
    where: { id: payload.userId },
    select: { id: true, email: true, username: true, refreshTokenHash: true },
  });
  if (!user?.refreshTokenHash) return null;
  const valid = isFamily(user.refreshTokenHash)
    ? payload.fid === user.refreshTokenHash
    : await bcrypt.compare(refreshToken, user.refreshTokenHash);
  return valid ? { id: user.id, email: user.email, username: user.username } : null;
}

export async function logoutUser(userId: string) {
  await prisma.user.update({
    where: { id: userId },
    data: { refreshTokenHash: null },
  });
}
