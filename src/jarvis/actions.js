// Ejecuta en la app las acciones que Jarvis pide. Este archivo es la autoridad:
// valida rutas, bloquea campos sensibles y pide permiso antes de cada clic.
import { esSensible, etiquetaDe } from "./screenContext.js";

const buscar = (id) => document.querySelector(`[data-jarvis-id="${CSS.escape(String(id))}"]`);

// Escribe en inputs controlados por React: hay que usar el setter nativo y disparar eventos
function escribirValor(el, valor) {
  const proto =
    el instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : el instanceof HTMLSelectElement
      ? HTMLSelectElement.prototype
      : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value").set.call(el, valor);
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
}

function rellenar(accion) {
  const el = buscar(accion.id);
  if (!el) return { ok: false, texto: `No encontré el campo ${accion.id}` };
  const nombre = etiquetaDe(el) || accion.id;
  if (esSensible(el)) return { ok: false, texto: `"${nombre}" es un campo sensible: llénalo tú` };
  if (el.disabled || el.readOnly) return { ok: false, texto: `"${nombre}" no se puede editar` };
  if (el.type === "file") return { ok: false, texto: "No puedo subir archivos" };

  const valor = String(accion.valor ?? "");

  if (el.type === "checkbox" || el.type === "radio") {
    const marcado = /^(true|si|sí|1|yes)$/i.test(valor);
    if (el.checked !== marcado) el.click();
    return { ok: true, texto: `${marcado ? "Marqué" : "Desmarqué"} "${nombre}"` };
  }

  if (el instanceof HTMLSelectElement) {
    const buscado = valor.trim().toLowerCase();
    const opcion = [...el.options].find(
      (o) => o.value.toLowerCase() === buscado || o.text.trim().toLowerCase() === buscado
    );
    if (!opcion) return { ok: false, texto: `La opción "${valor}" no existe en "${nombre}"` };
    escribirValor(el, opcion.value);
    return { ok: true, texto: `Elegí "${opcion.text.trim()}" en "${nombre}"` };
  }

  escribirValor(el, valor);
  return { ok: true, texto: `Rellené "${nombre}"` };
}

async function clic(accion, confirmar) {
  const el = buscar(accion.id);
  if (!el) return { ok: false, texto: `No encontré el botón ${accion.id}` };
  const texto = (el.innerText || el.getAttribute("aria-label") || accion.id).trim().slice(0, 60);
  const permitido = await confirmar(`Jarvis quiere hacer clic en "${texto}". ¿Lo permites?`);
  if (!permitido) return { ok: false, texto: `Cancelaste el clic en "${texto}"` };
  el.click();
  return { ok: true, texto: `Hice clic en "${texto}"` };
}

export async function ejecutarAccion(
  accion,
  { rutas, navegar, confirmar = (mensaje) => Promise.resolve(window.confirm(mensaje)) }
) {
  try {
    switch (accion.tipo) {
      case "navegar":
        if (!rutas.some((r) => r.ruta === accion.ruta)) {
          return { ok: false, texto: `Ruta no permitida: ${accion.ruta}` };
        }
        navegar(accion.ruta);
        return { ok: true, texto: `Fui a ${accion.ruta}` };
      case "rellenar_campo":
        return rellenar(accion);
      case "hacer_clic":
        return await clic(accion, confirmar);
      default:
        return { ok: false, texto: `Acción desconocida: ${accion.tipo}` };
    }
  } catch (e) {
    console.error("Error ejecutando acción:", e);
    return { ok: false, texto: "No pude ejecutar la acción" };
  }
}
