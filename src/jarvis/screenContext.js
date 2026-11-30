// Captura lo que el usuario ve en pantalla para dárselo a Jarvis como contexto.
const MAX_TEXTO = 6000;
const MAX_ELEMENTOS = 40;
const SENSIBLE = /pass|contrase|cvv|cvc|card|tarjeta|iban|curp|ssn|cc-/i;

let contador = 0;

export function esSensible(el) {
  return SENSIBLE.test(`${el.type ?? ""} ${el.name ?? ""} ${el.id ?? ""} ${el.autocomplete ?? ""}`);
}

export function etiquetaDe(el) {
  const l = el.labels?.[0]?.innerText;
  return (l || el.getAttribute("aria-label") || el.getAttribute("placeholder") || el.name || el.id || "").trim();
}

function visible(el) {
  if (!el || el.closest("[data-jarvis-ignore],[aria-hidden='true'],[hidden]")) return false;
  if (typeof el.checkVisibility === "function") {
    return el.checkVisibility({ checkVisibilityCSS: true, visibilityProperty: true });
  }
  return el.getClientRects().length > 0;
}

// Marca cada elemento con un id corto (j1, j2...) que Jarvis usa para referirse a él
function marcar(el) {
  if (!el.dataset.jarvisId) el.dataset.jarvisId = `j${++contador}`;
  return el.dataset.jarvisId;
}

function extraerTexto(raiz) {
  const walker = document.createTreeWalker(raiz, NodeFilter.SHOW_TEXT, {
    acceptNode(nodo) {
      const padre = nodo.parentElement;
      if (!padre || !nodo.textContent.trim()) return NodeFilter.FILTER_REJECT;
      if (["SCRIPT", "STYLE", "NOSCRIPT", "TEXTAREA"].includes(padre.tagName)) return NodeFilter.FILTER_REJECT;
      return visible(padre) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
    },
  });
  const partes = [];
  let total = 0;
  while (total < MAX_TEXTO && walker.nextNode()) {
    const t = walker.currentNode.textContent.replace(/\s+/g, " ").trim();
    partes.push(t);
    total += t.length + 1;
  }
  return partes.join("\n").slice(0, MAX_TEXTO);
}

export function capturarPantalla(selectorRaiz = "main") {
  const raiz = document.querySelector(selectorRaiz) ?? document.body;

  const campos = [...raiz.querySelectorAll("input, textarea, select")]
    .filter((el) => el.type !== "hidden" && visible(el) && !esSensible(el))
    .slice(0, MAX_ELEMENTOS)
    .map((el) => ({
      id: marcar(el),
      etiqueta: etiquetaDe(el),
      tipo: el.tagName === "SELECT" ? "select" : el.type,
      valor: el.type === "checkbox" || el.type === "radio" ? el.checked : String(el.value).slice(0, 100),
      ...(el.tagName === "SELECT" && { opciones: [...el.options].map((o) => o.text.trim()).slice(0, 30) }),
    }));

  const botones = [...raiz.querySelectorAll("button, a[href], [role='button']")]
    .filter(visible)
    .map((el) => ({ el, texto: (el.innerText || el.getAttribute("aria-label") || "").trim() }))
    .filter((b) => b.texto)
    .slice(0, MAX_ELEMENTOS)
    .map((b) => ({ id: marcar(b.el), texto: b.texto.slice(0, 80) }));

  const seleccion = (window.getSelection?.()?.toString() ?? "").trim().slice(0, 1000);

  return {
    ruta: window.location.pathname,
    titulo: document.title,
    texto: extraerTexto(raiz),
    seleccion,
    campos,
    botones,
  };
}
