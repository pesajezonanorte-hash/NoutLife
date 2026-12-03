function a(t){for(let e of document.querySelectorAll("[data-wa]"))e.href=`https://wa.me/${t}?text=${encodeURIComponent(e.dataset.wa.replace(/\\n/g,`
`))}`,e.target="_blank",e.rel="noopener"}export{a};
