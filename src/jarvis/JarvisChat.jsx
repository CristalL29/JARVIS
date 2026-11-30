import { useEffect, useRef, useState } from "react";
import { useJarvis } from "./useJarvis.js";
import "./jarvis.css";

const Reconocimiento =
  typeof window !== "undefined" ? window.SpeechRecognition || window.webkitSpeechRecognition : null;

/**
 * Props:
 * - endpoint:    URL del backend (por defecto http://localhost:3001/api/jarvis)
 * - rutas:       [{ ruta: "/contacto", descripcion: "Formulario de contacto" }]
 * - navegar:     función para cambiar de ruta (por ejemplo, la de useNavigate de react-router)
 * - selectorRaiz: contenedor del contenido que Jarvis "ve" (por defecto "main")
 * - onRespuesta: callback con el texto de cada respuesta (útil para leerla con tu módulo TTS)
 */
export default function JarvisChat({
  endpoint = "http://localhost:3001/api/jarvis",
  rutas = [],
  navegar,
  selectorRaiz,
  onRespuesta,
}) {
  const [abierto, setAbierto] = useState(false);
  const [texto, setTexto] = useState("");
  const [escuchando, setEscuchando] = useState(false);
  const fin = useRef(null);
  const { mensajes, cargando, error, enviar, limpiar } = useJarvis({
    endpoint,
    rutas,
    navegar,
    selectorRaiz,
    onRespuesta,
  });

  useEffect(() => {
    fin.current?.scrollIntoView({ block: "end" });
  }, [mensajes, cargando]);

  useEffect(() => {
    if (!abierto) return;
    const alTeclear = (e) => e.key === "Escape" && setAbierto(false);
    window.addEventListener("keydown", alTeclear);
    return () => window.removeEventListener("keydown", alTeclear);
  }, [abierto]);

  const alEnviar = (e) => {
    e.preventDefault();
    enviar(texto);
    setTexto("");
  };

  const dictar = () => {
    if (!Reconocimiento) return;
    const rec = new Reconocimiento();
    rec.lang = "es-MX";
    rec.onstart = () => setEscuchando(true);
    rec.onend = () => setEscuchando(false);
    rec.onresult = (e) => enviar(e.results[0][0].transcript);
    rec.start();
  };

  return (
    <div className="jarvis" data-jarvis-ignore>
      {abierto && (
        <section className="jarvis__panel" aria-label="Asistente Jarvis">
          <header className="jarvis__cabecera">
            <h2 className="jarvis__titulo">Jarvis</h2>
            <button type="button" className="jarvis__secundario" onClick={limpiar}>
              Nueva conversación
            </button>
            <button
              type="button"
              className="jarvis__secundario"
              onClick={() => setAbierto(false)}
              aria-label="Cerrar Jarvis"
            >
              Cerrar
            </button>
          </header>

          <div className="jarvis__mensajes" role="log" aria-live="polite">
            {mensajes.length === 0 && (
              <p className="jarvis__vacio">
                Pregúntame lo que quieras, pídeme que te lleve a una sección o que llene un formulario.
              </p>
            )}
            {mensajes.map((m, i) => (
              <div key={i} className={`jarvis__msg jarvis__msg--${m.role}`}>
                {m.content && <p>{m.content}</p>}
                {m.acciones?.length > 0 && (
                  <ul className="jarvis__acciones">
                    {m.acciones.map((a, j) => (
                      <li key={j}>{a}</li>
                    ))}
                  </ul>
                )}
              </div>
            ))}
            {cargando && <p className="jarvis__estado">Pensando…</p>}
            <div ref={fin} />
          </div>

          {error && (
            <p className="jarvis__error" role="alert">
              {error}
            </p>
          )}

          <form className="jarvis__form" onSubmit={alEnviar}>
            <label className="jarvis__sr" htmlFor="jarvis-entrada">
              Mensaje para Jarvis
            </label>
            <input
              id="jarvis-entrada"
              value={texto}
              onChange={(e) => setTexto(e.target.value)}
              placeholder="Escribe tu mensaje"
              autoComplete="off"
            />
            {Reconocimiento && (
              <button type="button" onClick={dictar} aria-pressed={escuchando} className="jarvis__secundario">
                {escuchando ? "Escuchando…" : "Hablar"}
              </button>
            )}
            <button type="submit" disabled={cargando || !texto.trim()} className="jarvis__primario">
              Enviar
            </button>
          </form>
        </section>
      )}

      <button
        type="button"
        className="jarvis__abrir"
        aria-expanded={abierto}
        onClick={() => setAbierto((a) => !a)}
      >
        {abierto ? "Cerrar Jarvis" : "Jarvis"}
      </button>
    </div>
  );
}
