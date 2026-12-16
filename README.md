# Classy&SassyM

**Classy&SassyM** es un reproductor de música de escritorio moderno construido con **Electron + React 19 + TypeScript + WebGL2 + Web Audio API**, diseñado con estética *Glassy*, iluminación ambiental reactiva a la portada, ilustración progresiva de alta fidelidad, onda de audio fluida multicapa y motor de letras sincronizadas.

---

## Características principales

- **Fondo ambiental dinámico por GPU (WebGL2):** extrae automáticamente la paleta cromática dominante de la portada y anima un campo fluido con ruido *Simplex* calibrado para conservar alto contraste y legibilidad.
- **Portada original + Vinilo con inercia física:** carátula en alta resolución con disco de vinilo realista detrás que acelera suavemente al reproducir y desacelera con inercia al pausar (configurable).
- **Ilustración progresiva de alta fidelidad (sin punteado):**
  - Filtrado bilateral preservador de bordes + extracción de curvas vectoriales continuas suavizadas (*Chaikin / splines cuadráticas*), descartando microfragmentos cortos para evitar el efecto de puntos sueltos.
  - Dos modos seleccionables desde **Configuración**: **Ilustración fiel** (capas de pinceladas guiadas por flujo isófota + tinta vectorial con los colores reales del álbum) y **Trazo vectorial**.
  - El porcentaje de progreso permanece oculto por defecto para mantener el lienzo limpio, con opción activable en **Configuración**.
- **Letras sincronizadas (*GlassyFlow*):**
  - Lectura automática de letras sincronizadas **incrustadas en el archivo** (`ID3v2 SYLT`, `USLT` con marcas de tiempo y comentarios Vorbis `LYRICS` en FLAC) o desde un archivo **`.lrc` externo** en la misma carpeta y con el mismo nombre de la canción.
  - Desenfoque gaussiano progresivo en líneas inactivas, auto-scroll centrado suave y salto directo al hacer clic sobre cualquier verso.
- **Onda de audio fluida (*Catmull-Rom Multi-Ribbon*):** visualizador en tiempo real mediante `AnalyserNode` con curvas cúbicas suavizadas, filamento armónico secundario y reflejo vertical atenuado.
- **Cola automática por carpeta y controles completos:**
  - Al abrir o arrastrar una pista (`.mp3`, `.flac`, `.wav`, `.ogg`, `.m4a`, `.aac`, `.opus`), encola automáticamente las demás canciones compatibles de esa misma carpeta.
  - Orden de transporte: **Aleatorio → Anterior / Reiniciar → Reproducir / Pausa → Siguiente → Repetir (desactivado / carpeta / canción)**.

---

## Requisitos

- **Node.js** `>= 20` y **npm** `>= 10`.

## Instalación y ejecución

```bash
# Instalar dependencias
npm install

# Compilar y abrir Classy&SassyM
npm start
```

### Scripts disponibles

| Comando | Descripción |
| --- | --- |
| `npm start` | Compila el proceso principal y el frontend y lanza la aplicación de escritorio |
| `npm run build` | Compila TypeScript (`electron/`) y el bundle de producción (`dist/`) |
| `npm run preview:electron` | Abre Electron directamente usando la última compilación generada |
| `npm run dev:vite` | Inicia el servidor de desarrollo Vite en `http://localhost:5173` |

---

## Atajos de teclado

| Acción | Tecla / Control |
| --- | --- |
| Abrir canción | `O`, botón **Abrir** o arrastrar archivo a la ventana |
| Reproducir / Pausar | `Espacio` |
| Aleatorio | `S` |
| Canción anterior / Reiniciar | `P` o `Re Pág` |
| Siguiente canción | `N` o `Av Pág` |
| Modo de repetición (ninguna / carpeta / canción) | `R` |
| Retroceder / Adelantar 5 s | `←` / `→` |
| Subir / Bajar volumen | `↑` / `↓`, `+` / `-` o rueda del ratón sobre la barra inferior |
| Silenciar | `M` |

---

## Estructura del proyecto

```text
Classy&SassyM/
├── assets/
│   └── icon.ico                         # Icono de la aplicación
├── electron/
│   ├── main.ts                          # Ventana sin bordes, protocolo seguro media:// e IPC
│   ├── metadata.ts                      # Parser nativo ID3v2 (APIC/SYLT/USLT), FLAC, WAV y .lrc
│   └── preload.ts                       # Puente seguro contextIsolation + sandbox
├── public/
│   └── icon.ico
├── src/
│   ├── components/
│   │   ├── AmbientShader.tsx            # Shader WebGL2 con ruido Simplex y paleta dinámica
│   │   ├── FluidWaveform.tsx            # Onda fluida Catmull-Rom con reflejo vertical
│   │   ├── ProgressiveCoverCanvas.tsx   # Lienzo HiDPI de ilustración progresiva fiel
│   │   ├── SettingsPopover.tsx          # Panel de preferencias (porcentaje, estilo, vinilo, fondo)
│   │   ├── SyncedLyricsPanel.tsx        # Motor de letras sincronizadas con desenfoque progresivo
│   │   └── VinylArtwork.tsx             # Carátula principal + disco de vinilo con inercia
│   ├── utils/
│   │   ├── coverArtist.ts               # Filtro bilateral, encadenado de curvas largas y pinceladas
│   │   └── palette.ts                   # Extracción perceptual de paleta y contraste accesible
│   ├── App.tsx
│   ├── main.tsx
│   ├── styles.css
│   └── types.ts
├── index.html
├── package.json
├── tsconfig.electron.json
├── tsconfig.json
└── vite.config.ts
```
