# ♥ EuroBongue

Juego de líneas temporales para jugar en grupo con canciones de Eurovisión. Una pantalla grande (tele u ordenador) hace de "mesa" y reproduce la música; cada jugador juega desde su móvil.

## Cómo se juega

- **Pantalla de juego (`tv.html`)**: crea la sala y muestra un QR. Ahí se ven los equipos, sus cartas y sus tokens. Por ahí suena la música: la previsualización de 30 s de iTunes (sin anuncios) y, si una canción no está, YouTube con el vídeo tapado. La cuenta atrás no empieza hasta que la canción suena, así que los anuncios no gastan tiempo. El anfitrión (o la pantalla) puede terminar la partida en cualquier momento: gana el equipo con más cartas. Si sale un anuncio o una canción no suena, el anfitrión (desde su móvil) o la pantalla pueden **saltar la canción** sin gastar tokens.
- **Handicap por equipo** (lo elige el anfitrión antes de empezar, equipo por equipo): cartas menos para ganar (mínimo 3), tokens extra al empezar, una pista en cada canción (país, artista, título o una al azar; lo que da la pista cuenta como acertado para el token) y modo experto (para quedarse la carta también hay que acertar el país).
- **Salas**: la pantalla tiene un botón **Cerrar sala**, y crear una partida nueva cierra la anterior. Los móviles avisan de que la sala se ha cerrado, de que la pantalla no está conectada (vuelven solos cuando la pantalla regresa) o de que no hay internet. Cada jugador puede **salir de la sala**, y al abrir el juego se ofrece volver a la última sala.
- **Móviles (`play.html`)**: cada jugador escanea el QR, escribe su nombre y elige equipo (de 2 a 4 equipos). El primero en entrar es el **anfitrión**: configura la partida y la empieza.
- Cada equipo empieza con una carta descubierta y con 2 tokens.
- En cada turno sale una carta con animación y suena la canción. Hay unos segundos de escucha y después **60 segundos** de cuenta atrás.
- Todos los miembros del equipo votan dónde va la canción. El **capitán** decide y confirma. Si se acaba el tiempo, cuenta la posición que haya elegido el capitán o, si no eligió ninguna, la más votada.
- Si la posición es correcta, el equipo se queda la carta. Dos canciones del mismo año valen en cualquier orden.
- **+1 token** por acertar el país y el título, o el país y el cantante. Se aceptan pequeñas faltas de ortografía y no hace falta poner tildes.
- **Nul points**: si la canción quedó última y la aciertas, ganas 1 token más.
- **¿Fue la ganadora?**: apuesta opcional. +1 token si aciertas, −1 si fallas.
- **Saltar canción**: cuesta 1 token.
- **Canjear tokens**: con 3 tokens, el capitán puede cambiarlos por una carta, fuera del turno de su equipo.
- Máximo **5 tokens** por equipo. Gana el primer equipo que junta **12 cartas**.
- Modos de partida: todas las canciones, solo ganadoras, solo top 10, desde el año 2000, y por décadas. La carta se coloca en su sitio entre todas las de tu línea temporal: con N cartas hay N+1 huecos.

## Catálogo

`js/songs.js` tiene 379 canciones:

- El top 10 completo de 2008 a 2025 (en 2020 no hubo festival).
- Todas las ganadoras desde 1956 (en 1969 hubo cuatro).
- 9 canciones "nul points" o que quedaron últimas.
- 145 canciones más de 2006 a 2025 sacadas de una biblioteca de Apple Music (`tools/library_src.py`), muchas fuera del top 10 o eliminadas en semifinal. Su año, país y puesto están comprobados en Wikipedia (`tools/check_wiki.py`, `tools/add_library.py`).

351 de las 379 canciones tienen la previsualización de iTunes (`tools/fetch_itunes.py` y `tools/merge_itunes.py`). Además, cada canción tiene hasta 3 vídeos de YouTube de reserva, comprobados para que se puedan reproducir dentro de la web, casi todos del canal oficial de Eurovisión. Si uno falla, el juego prueba el siguiente; si fallan todos, saca otra carta gratis.

Para añadir canciones, edita `tools/songs_src.py` y ejecuta `python3 tools/fetch_yt.py`. Después convierte `tools/songs_yt.json` en `js/songs.js` (o pídeselo a Claude).

## Probar en tu ordenador

```bash
python3 -m http.server 8765 --bind 127.0.0.1
```

Abre `http://127.0.0.1:8765/tv.html` y, en otras pestañas, `play.html?room=CÓDIGO&p=1`, `&p=2`, etc. Sin Firebase configurado el juego funciona en **modo local**: solo entre pestañas del mismo navegador.

## 1. Configurar Firebase (para jugar con móviles)

1. Entra en <https://console.firebase.google.com> y pulsa **Crear un proyecto**. Llámalo por ejemplo `eurobongue`. Google Analytics no hace falta.
2. En el menú, **Compilación → Realtime Database → Crear base de datos**. Ubicación: `europe-west1`. Empieza en **modo bloqueado**.
3. En la pestaña **Reglas**, pega el contenido de `database.rules.json` y pulsa **Publicar**.
4. Ve a ⚙️ **Configuración del proyecto → Tus apps** y pulsa el icono web `</>`. Registra la app con el nombre `EuroBongue` (sin Hosting).
5. Copia los valores de `firebaseConfig` en `js/firebase-config.js`. Asegúrate de que `databaseURL` está relleno; si no aparece, cópialo de la parte de arriba de la página de Realtime Database.

La configuración web de Firebase no es secreta: puede estar en el código público. Las reglas solo permiten leer y escribir dentro de salas con código de 4 letras.

## 2. Publicar en GitHub Pages

1. En GitHub, crea un repositorio **público** llamado `eurobongue`. GitHub Pages es gratis en repositorios públicos.
2. Sube todos los archivos de esta carpeta, con *Add file → Upload files* o con `git push`.
3. Ve a **Settings → Pages → Build and deployment**. Elige *Deploy from a branch*, rama `main` y carpeta `/ (root)`.
4. En uno o dos minutos estará en `https://TU_USUARIO.github.io/eurobongue/`.
   - Tele: `https://TU_USUARIO.github.io/eurobongue/tv.html`
   - En el iPhone, abre la web en Safari y pulsa **Compartir → Añadir a pantalla de inicio**. Se abrirá a pantalla completa, como una app, y la pantalla no se apagará mientras juegas.

## Archivos

| Archivo | Qué es |
|---|---|
| `index.html` | Portada con las reglas |
| `tv.html` + `js/tv.js` | Pantalla de juego y motor del juego (la TV decide los resultados) |
| `play.html` + `js/play.js` | Pantalla del móvil |
| `js/common.js` | Reglas compartidas: comparación de respuestas, países, ajustes |
| `js/db.js` | Tiempo real: Firebase o modo local |
| `js/songs.js` | Catálogo de canciones |
| `database.rules.json` | Reglas de seguridad de Firebase |

EuroBongue es un proyecto de aficionados, no oficial, sin relación con la UER ni con el Festival de Eurovisión.

## Versiones

Cada vez que publiques cambios, sube el número en `js/common.js` (`VERSION`) y en `version.json`. La pantalla de la tele se actualiza sola si no hay una partida en marcha, y los móviles avisan si su versión no coincide con la de la tele. La versión se ve en la portada de la pantalla de juego.
