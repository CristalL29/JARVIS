import { useCallback, useRef, useState } from "react";
import { capturarPantalla } from "./screenContext.js";
import { ejecutarAccion } from "./actions.js";

const MAX_PASOS = 4; // máximo de rondas (por ejemplo: navegar → rellenar → confirmar)
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

const navegarPorDefecto = (ruta) => {
  window.history.pushState({}, "", ruta);
  window.dispatchEvent(new PopStateEvent("popstate"));
};

export function useJarvis({
  endpoint,
  rutas = [],
  navegar = navegarPorDefecto,
  selectorRaiz = "main",
  onRespuesta,
}) {
  const [mensajes, setMensajes] = useState([]); // lo que se ve en el chat
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState("");
  const historial = useRef([]); // lo que se envía a la API

  const enviar = useCallback(
    async (texto) => {
      const limpio = texto.trim();
      if (!limpio || cargando) return;
      setError("");
      setCargando(true);
      setMensajes((m) => [...m, { role: "user", content: limpio }]);
      historial.current.push({ role: "user", content: limpio });

      try {
        for (let paso = 0; paso < MAX_PASOS; paso++) {
          const res = await fetch(endpoint, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              mensajes: historial.current.slice(-24),
              rutas,
              pantalla: capturarPantalla(selectorRaiz),
            }),
          });
          if (!res.ok) throw new Error("http");
          const datos = await res.json();
          const acciones = datos.acciones ?? [];
          let respuesta = datos.respuesta ?? "";

          const resultados = [];
          for (const accion of acciones) {
            resultados.push(await ejecutarAccion(accion, { rutas, navegar }));
          }
          const notas = resultados.map((r) => r.texto);

          if (!respuesta && !notas.length) respuesta = "No tengo una respuesta para eso.";
          setMensajes((m) => [...m, { role: "assistant", content: respuesta, acciones: notas }]);
          if (respuesta) onRespuesta?.(respuesta);

          historial.current.push({
            role: "assistant",
            content:
              [respuesta, notas.length ? `[Acciones ejecutadas: ${notas.join("; ")}]` : ""]
                .filter(Boolean)
                .join("\n") || "(sin respuesta)",
          });

          // Si la pantalla cambió, vuelve a mirarla y deja que Jarvis continúe
          const cambioPantalla = acciones.some(
            (a, i) => resultados[i].ok && (a.tipo === "navegar" || a.tipo === "hacer_clic")
          );
          if (!cambioPantalla || paso === MAX_PASOS - 1) break;
          await esperar(700);
          historial.current.push({
            role: "user",
            content:
              "[Sistema] La pantalla cambió tras tus acciones. Continúa con lo que falta de la petición del usuario; si ya terminaste, responde sin usar herramientas.",
          });
        }
      } catch {
        setError("No pude comunicarme con Jarvis. Revisa que el servidor esté activo.");
      } finally {
        setCargando(false);
      }
    },
    [cargando, endpoint, rutas, navegar, selectorRaiz, onRespuesta]
  );

  const limpiar = useCallback(() => {
    historial.current = [];
    setMensajes([]);
    setError("");
  }, []);

  return { mensajes, cargando, error, enviar, limpiar };
}
