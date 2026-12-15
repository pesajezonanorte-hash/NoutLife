import { z } from 'zod';
import { proLockMessage } from '../middleware/plan.middleware';
import type { ProZone } from '../lib/plans';
import { getPlan } from '../services/billing.service';
import { getTodayPlan } from '../services/dashboard.service';
import * as habits from '../services/habit.service';
import * as journal from '../services/journal.service';
import * as meals from '../services/meal.service';
import * as quests from '../services/quest.service';
import * as sleep from '../services/sleep.service';
import * as workouts from '../services/workout.service';
import { createJournalSchema, createMealSchema, createSleepSchema, MEAL_TYPES } from '../schemas/activity.schemas';
import { isValidCalendarDate } from '../lib/calendar';

/**
 * Herramientas del conector MCP. Cada una llama al mismo servicio que usa la web, valida con
 * los mismos esquemas y respeta los candados de NoutLife Lite. Ninguna borra datos, paga ni
 * toca la cuenta.
 */

type JsonSchema = Record<string, unknown>;

export interface McpTool {
  name: string;
  title: string;
  description: string;
  inputSchema: JsonSchema;
  readOnly: boolean;
  /** Zona Pro que exige (en Lite responde con el mismo mensaje que la web). */
  zone?: ProZone;
  input: z.ZodTypeAny;
  run: (userId: string, args: any) => Promise<unknown>;
}

/** Error con un mensaje para la persona; el servidor lo devuelve como resultado con isError. */
export class ToolError extends Error {}

const calendarDay = z.string().refine(isValidCalendarDate, 'La fecha debe ser AAAA-MM-DD.');
const DAY: JsonSchema = { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$', description: 'Día en formato AAAA-MM-DD (por defecto, hoy).' };
const INSTANT: JsonSchema = { type: 'string', format: 'date-time', description: 'Fecha y hora ISO 8601 con zona horaria, p. ej. 2026-12-15T23:30:00-05:00.' };
const ID: JsonSchema = { type: 'string', minLength: 1, maxLength: 64 };

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

export const TOOLS: McpTool[] = [
  {
    name: 'resumen_de_hoy',
    title: 'Resumen de hoy',
    description: 'Plan de hoy en NoutLife: hábitos pendientes, misiones activas, agenda, último sueño y último entrenamiento.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    readOnly: true,
    input: z.object({}).strict(),
    run: (userId) => getTodayPlan(userId),
  },

  // ─── Diario ────────────────────────────────────────────────────────────────
  {
    name: 'anotar_diario',
    title: 'Anotar en el diario',
    description: 'Escribe una entrada nueva en el diario de NoutLife.',
    inputSchema: {
      type: 'object',
      properties: {
        content: { type: 'string', minLength: 1, maxLength: 20000, description: 'Texto de la entrada.' },
        title: { type: 'string', maxLength: 200 },
        mood: { type: 'integer', minimum: 1, maximum: 5, description: 'Ánimo de 1 (muy mal) a 5 (muy bien).' },
        tags: { type: 'array', items: { type: 'string', maxLength: 50 }, maxItems: 20 },
        date: DAY,
      },
      required: ['content'],
      additionalProperties: false,
    },
    readOnly: false,
    zone: 'journal',
    input: createJournalSchema,
    run: async (userId, args) => {
      const entry = await journal.createJournalEntry(userId, args);
      return { id: entry.id, title: entry.title, date: iso(entry.date), mood: entry.mood };
    },
  },
  {
    name: 'ver_diario',
    title: 'Ver el diario',
    description: 'Lista las entradas del diario de un mes o que contengan un texto (hasta 20, las más recientes).',
    inputSchema: {
      type: 'object',
      properties: {
        month: { type: 'string', pattern: '^\\d{4}-\\d{2}$', description: 'Mes AAAA-MM.' },
        search: { type: 'string', maxLength: 100 },
      },
      additionalProperties: false,
    },
    readOnly: true,
    zone: 'journal',
    input: z.object({ month: z.string().regex(/^\d{4}-\d{2}$/).optional(), search: z.string().max(100).optional() }).strict(),
    run: async (userId, args) => {
      const entries = await journal.listJournal(userId, args);
      return entries.slice(0, 20).map((e) => ({ id: e.id, date: iso(e.date), title: e.title, mood: e.mood, tags: e.tags, content: e.content }));
    },
  },

  // ─── Comida ────────────────────────────────────────────────────────────────
  {
    name: 'registrar_comida',
    title: 'Registrar comida',
    description: 'Anota una comida en NoutLife. Pon calorías y macros solo si la persona las dio o se pueden estimar con confianza.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', minLength: 1, maxLength: 200, description: 'Qué comió.' },
        mealType: { type: 'string', enum: MEAL_TYPES.filter((t) => t !== 'WATER'), description: 'BREAKFAST desayuno, LUNCH almuerzo, DINNER cena, SNACK merienda.' },
        calories: { type: 'number', minimum: 0 },
        protein: { type: 'number', minimum: 0, description: 'Gramos.' },
        carbs: { type: 'number', minimum: 0, description: 'Gramos.' },
        fat: { type: 'number', minimum: 0, description: 'Gramos.' },
        date: DAY,
      },
      required: ['name', 'mealType'],
      additionalProperties: false,
    },
    readOnly: false,
    zone: 'food',
    input: createMealSchema.omit({ waterMl: true }).extend({ mealType: z.enum(['BREAKFAST', 'LUNCH', 'DINNER', 'SNACK']), date: calendarDay.optional() }).strict(),
    run: async (userId, args) => {
      const meal = await meals.createMeal(userId, args);
      return { id: meal.id, name: meal.name, mealType: meal.mealType, calories: meal.calories, date: iso(meal.date) };
    },
  },
  {
    name: 'registrar_agua',
    title: 'Registrar agua',
    description: 'Suma agua tomada (en mililitros) al día.',
    inputSchema: {
      type: 'object',
      properties: { ml: { type: 'integer', minimum: 1, maximum: 5000, description: 'Mililitros, p. ej. 250 por vaso.' }, date: DAY },
      required: ['ml'],
      additionalProperties: false,
    },
    readOnly: false,
    zone: 'food',
    input: z.object({ ml: z.number().int().min(1).max(5000), date: calendarDay.optional() }).strict(),
    run: async (userId, args) => {
      // Igual que la web (Comida y avisos): una fila WATER llamada «Agua».
      const meal = await meals.createMeal(userId, { name: 'Agua', mealType: 'WATER', waterMl: args.ml, date: args.date });
      return { id: meal.id, waterMl: meal.waterMl, date: iso(meal.date) };
    },
  },
  {
    name: 'ver_comidas',
    title: 'Ver comidas del día',
    description: 'Comidas y agua registradas en un día.',
    inputSchema: { type: 'object', properties: { date: DAY }, additionalProperties: false },
    readOnly: true,
    zone: 'food',
    input: z.object({ date: calendarDay.optional() }).strict(),
    run: async (userId, args) => {
      const list = await meals.listMeals(userId, args.date ?? todayKey());
      return list.map((m) => ({ id: m.id, name: m.name, mealType: m.mealType, calories: m.calories, protein: m.protein, carbs: m.carbs, fat: m.fat, waterMl: m.waterMl, date: iso(m.date) }));
    },
  },

  // ─── Sueño ─────────────────────────────────────────────────────────────────
  {
    name: 'registrar_sueno',
    title: 'Registrar sueño',
    description: 'Anota una noche de sueño o una siesta. Usa la zona horaria de la persona en las horas.',
    inputSchema: {
      type: 'object',
      properties: {
        bedtime: { ...INSTANT, description: 'Hora en que se durmió (ISO 8601 con zona horaria).' },
        wakeTime: { ...INSTANT, description: 'Hora en que despertó (ISO 8601 con zona horaria).' },
        quality: { type: 'integer', minimum: 1, maximum: 5, description: 'Calidad de 1 (peor) a 5 (mejor).' },
        notes: { type: 'string', maxLength: 2000 },
        isNap: { type: 'boolean', description: 'true si fue una siesta.' },
        caffeineLate: { type: 'boolean' },
        screensBeforeBed: { type: 'boolean' },
        exercisedToday: { type: 'boolean' },
      },
      required: ['bedtime', 'wakeTime', 'quality'],
      additionalProperties: false,
    },
    readOnly: false,
    zone: 'sleep',
    input: createSleepSchema,
    run: async (userId, args) => {
      const log = await sleep.createSleep(userId, args);
      return { id: log.id, durationHours: log.duration, quality: log.quality, sleepScore: log.sleepScore, isNap: log.isNap };
    },
  },
  {
    name: 'ver_sueno',
    title: 'Ver estadísticas de sueño',
    description: 'Promedios y racha de sueño de la persona.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    readOnly: true,
    zone: 'sleep',
    input: z.object({}).strict(),
    run: (userId) => sleep.getSleepStats(userId),
  },

  // ─── Gimnasio (Coliseo) ────────────────────────────────────────────────────
  {
    name: 'registrar_asistencia_gimnasio',
    title: 'Registrar asistencia al gimnasio',
    description: 'Marca que la persona fue al gimnasio ese día, sin detallar el entrenamiento.',
    inputSchema: { type: 'object', properties: { date: DAY }, additionalProperties: false },
    readOnly: false,
    zone: 'coliseo',
    input: z.object({ date: calendarDay.optional() }).strict(),
    run: async (userId, args) => {
      const a = await workouts.recordAttendance(userId, args.date);
      return { id: a.id, date: iso(a.date) };
    },
  },
  {
    name: 'buscar_ejercicios',
    title: 'Buscar ejercicios',
    description: 'Busca en el catálogo de ejercicios (incluidos los propios) para obtener su id antes de registrar un entrenamiento con series.',
    inputSchema: {
      type: 'object',
      properties: {
        search: { type: 'string', maxLength: 60, description: 'Nombre o parte del nombre, p. ej. «press banca».' },
        muscleGroup: { type: 'string', enum: ['Pecho', 'Espalda', 'Hombros', 'Bíceps', 'Tríceps', 'Piernas', 'Core', 'Cardio'] },
      },
      additionalProperties: false,
    },
    readOnly: true,
    zone: 'coliseo',
    input: z.object({ search: z.string().max(60).optional(), muscleGroup: z.string().max(40).optional() }).strict(),
    run: async (userId, args) => {
      const list = (await workouts.listExercises(userId, args.search, args.muscleGroup)) as Array<{ id: string; name: string; muscleGroup: string; equipment?: string | null }>;
      return list.slice(0, 30).map((e) => ({ id: e.id, name: e.name, muscleGroup: e.muscleGroup, equipment: e.equipment ?? null }));
    },
  },
  {
    name: 'registrar_entrenamiento',
    title: 'Registrar entrenamiento',
    description: 'Registra un entrenamiento terminado (fuerza, caminata o cardio), con duración y, si se conocen, ejercicios y series. Para las series, busca antes el id de cada ejercicio con buscar_ejercicios.',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', minLength: 1, maxLength: 200, description: 'P. ej. «Pierna» o «Caminata».' },
        kind: { type: 'string', enum: ['STRENGTH', 'WALK', 'CARDIO'], description: 'STRENGTH fuerza (por defecto), WALK caminata, CARDIO cardio.' },
        date: DAY,
        durationMinutes: { type: 'integer', minimum: 1, maximum: 1440 },
        distanceKm: { type: 'number', minimum: 0, maximum: 1000 },
        notes: { type: 'string', maxLength: 2000 },
        exercises: {
          type: 'array',
          maxItems: 30,
          items: {
            type: 'object',
            properties: {
              exerciseId: ID,
              sets: {
                type: 'array',
                maxItems: 30,
                items: {
                  type: 'object',
                  properties: {
                    weight: { type: 'number', minimum: 0, description: 'Kg.' },
                    reps: { type: 'integer', minimum: 0 },
                    durationSeconds: { type: 'integer', minimum: 0 },
                  },
                  additionalProperties: false,
                },
              },
            },
            required: ['exerciseId', 'sets'],
            additionalProperties: false,
          },
        },
      },
      required: ['title'],
      additionalProperties: false,
    },
    readOnly: false,
    zone: 'coliseo',
    input: z.object({
      title: z.string().trim().min(1).max(200),
      kind: z.enum(['STRENGTH', 'WALK', 'CARDIO']).optional(),
      date: calendarDay.optional(),
      durationMinutes: z.number().int().min(1).max(1440).optional(),
      distanceKm: z.number().min(0).max(1000).optional(),
      notes: z.string().max(2000).optional(),
      exercises: z.array(z.object({
        exerciseId: z.string().min(1).max(64),
        sets: z.array(z.object({
          weight: z.number().min(0).max(10000).optional(),
          reps: z.number().int().min(0).max(10000).optional(),
          durationSeconds: z.number().int().min(0).max(86400).optional(),
        }).strict()).max(30),
      }).strict()).max(30).optional(),
    }).strict(),
    run: async (userId, args) => {
      const draft = await workouts.createWorkout(userId, { title: args.title, kind: args.kind, date: args.date, notes: args.notes });
      let result: Awaited<ReturnType<typeof workouts.finishWorkout>>;
      try {
        result = await workouts.finishWorkout(userId, draft.id, {
        notes: args.notes,
        duration: args.durationMinutes,
        distanceKm: args.distanceKm,
        exercises: args.exercises?.map((ex: { exerciseId: string; sets: Array<{ weight?: number; reps?: number; durationSeconds?: number }> }, order: number) => ({
          exerciseId: ex.exerciseId,
          order,
          sets: ex.sets.map((s) => ({ weight: s.weight, reps: s.reps, duration: s.durationSeconds, completed: true })),
        })),
        });
      } catch (err) {
        // Sin terminar no queda un borrador suelto en el Coliseo (aún no dio XP).
        await workouts.deleteWorkout(userId, draft.id).catch(() => null);
        throw err;
      }
      return {
        id: result.workout.id,
        title: result.workout.title,
        date: iso(result.workout.date),
        durationMinutes: result.workout.duration,
        xpEarned: result.workout.xpEarned,
        achievementsUnlocked: (result.achievementsUnlocked as Array<{ name?: string }> | undefined)?.map((a) => a.name) ?? [],
      };
    },
  },
  {
    name: 'ver_entrenamientos',
    title: 'Ver entrenamientos recientes',
    description: 'Últimos entrenamientos registrados, con sus ejercicios.',
    inputSchema: { type: 'object', properties: { limit: { type: 'integer', minimum: 1, maximum: 20 } }, additionalProperties: false },
    readOnly: true,
    zone: 'coliseo',
    input: z.object({ limit: z.number().int().min(1).max(20).optional() }).strict(),
    run: async (userId, args) => {
      const list = await workouts.listWorkouts(userId, args.limit ?? 5);
      return list.map((w) => ({
        id: w.id,
        title: w.title,
        kind: w.kind,
        date: iso(w.date),
        durationMinutes: w.duration,
        finished: w.xpEarned > 0,
        exercises: w.exercises.map((we) => ({ name: we.exercise.name, sets: we.sets })),
      }));
    },
  },

  // ─── Misiones ──────────────────────────────────────────────────────────────
  {
    name: 'ver_misiones',
    title: 'Ver misiones',
    description: 'Lista las misiones (por defecto, las activas) con su id para poder completarlas.',
    inputSchema: {
      type: 'object',
      properties: { status: { type: 'string', enum: ['ACTIVE', 'COMPLETED', 'FAILED'], description: 'Por defecto ACTIVE.' } },
      additionalProperties: false,
    },
    readOnly: true,
    input: z.object({ status: z.enum(['ACTIVE', 'COMPLETED', 'FAILED']).optional() }).strict(),
    run: async (userId, args) => {
      const list = await quests.listQuests(userId, { status: args.status ?? 'ACTIVE' });
      return list.slice(0, 50).map((q) => ({
        id: q.id, title: q.title, description: q.description, type: q.type, difficulty: q.difficulty, category: q.category,
        xpReward: q.xpReward, goldReward: q.goldReward, deadline: iso(q.deadline), status: q.status, subObjectives: q.subObjectives,
      }));
    },
  },
  {
    name: 'completar_mision',
    title: 'Completar misión',
    description: 'Marca una misión activa como completada y entrega su XP y oro. Confirma con la persona cuál es antes de usarla.',
    inputSchema: { type: 'object', properties: { questId: ID }, required: ['questId'], additionalProperties: false },
    readOnly: false,
    input: z.object({ questId: z.string().min(1).max(64) }).strict(),
    run: async (userId, args) => {
      const result = (await quests.completeQuest(userId, args.questId)) as Record<string, unknown>;
      const rewards = result.rewards as { xpGained?: number; goldGained?: number; leveledUp?: boolean; newLevel?: number } | undefined;
      return { completed: true, rewards: rewards ?? null };
    },
  },

  // ─── Hábitos ───────────────────────────────────────────────────────────────
  {
    name: 'ver_habitos',
    title: 'Ver hábitos',
    description: 'Hábitos activos con su racha y si ya se marcaron hoy.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    readOnly: true,
    input: z.object({}).strict(),
    run: async (userId) => {
      const list = await habits.listHabits(userId);
      return list.map((h) => ({
        id: h.id, title: h.title, category: h.category, currentStreak: h.currentStreak, longestStreak: h.longestStreak,
        frequency: h.frequency, todayStatus: h.todayStatus,
      }));
    },
  },
  {
    name: 'marcar_habito',
    title: 'Marcar hábito',
    description: 'Marca un hábito como hecho (completed), fallado (failed) u omitido (skipped) hoy o en un día pasado.',
    inputSchema: {
      type: 'object',
      properties: {
        habitId: ID,
        status: { type: 'string', enum: ['completed', 'failed', 'skipped'] },
        notes: { type: 'string', maxLength: 500 },
        date: DAY,
      },
      required: ['habitId', 'status'],
      additionalProperties: false,
    },
    readOnly: false,
    input: z.object({
      habitId: z.string().min(1).max(64),
      status: z.enum(['completed', 'failed', 'skipped']),
      notes: z.string().max(500).optional(),
      date: calendarDay.optional(),
    }).strict(),
    run: async (userId, args) => {
      const result = (await habits.logHabit(userId, args.habitId, args.status, args.notes, args.date)) as Record<string, unknown>;
      const habit = result.habit as { title?: string; currentStreak?: number } | undefined;
      return { status: args.status, habit: habit ? { title: habit.title, currentStreak: habit.currentStreak } : null, rewards: result.rewards ?? null };
    },
  },
];

/** Día de hoy en Bogotá si no llega fecha (la mayoría de cuentas); el servicio usa el calendario de la persona donde importa. */
function todayKey(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date());
}

/** Mensajes para la persona de los errores que lanzan los servicios. */
const SERVICE_ERRORS: Record<string, string> = {
  QUEST_NOT_FOUND: 'No encontré esa misión activa (puede que ya esté completada).',
  HABIT_NOT_FOUND: 'No encontré ese hábito activo.',
  HABIT_ALREADY_COMPLETED: 'Ese hábito ya estaba completado ese día.',
  HABIT_LOG_FUTURE_DATE: 'No se pueden marcar hábitos en una fecha futura.',
  INVALID_HABIT_LOG_DATE: 'La fecha debe ser AAAA-MM-DD.',
  SLEEP_DURATION_INVALID: 'La duración del sueño no es válida: debe estar entre 1 min y 20 h.',
  WORKOUT_FUTURE_DATE: 'No se puede registrar un entrenamiento en una fecha futura.',
  WORKOUT_NOT_FOUND: 'No encontré ese entrenamiento.',
  INVALID_ATTENDANCE_DATE: 'La fecha de asistencia no es válida.',
  ATTENDANCE_FUTURE_DATE: 'No se puede registrar asistencia en una fecha futura.',
};

export function findTool(name: unknown): McpTool | undefined {
  return TOOLS.find((t) => t.name === name);
}

/** Valida, revisa el plan y ejecuta. Lanza ToolError con un texto para la persona. */
export async function callTool(tool: McpTool, userId: string, rawArgs: unknown): Promise<unknown> {
  const parsed = tool.input.safeParse(rawArgs ?? {});
  if (!parsed.success) {
    const detail = parsed.error.issues.map((i) => `${i.path.join('.') || 'datos'}: ${i.message}`).join('; ');
    throw new ToolError(`Datos no válidos. ${detail}`);
  }
  if (tool.zone && (await getPlan(userId)) !== 'pro') throw new ToolError(proLockMessage(tool.zone));
  try {
    return await tool.run(userId, parsed.data);
  } catch (err) {
    const code = err instanceof Error ? err.message : '';
    if (SERVICE_ERRORS[code]) throw new ToolError(SERVICE_ERRORS[code]);
    // Foreign key de un exerciseId inexistente, etc.
    if (typeof (err as { code?: unknown })?.code === 'string' && (err as { code: string }).code.startsWith('P2')) {
      throw new ToolError('Algún id no existe en tu cuenta. Búscalo de nuevo y vuelve a intentarlo.');
    }
    throw err;
  }
}
