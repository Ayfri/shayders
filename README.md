# Shayders

A modern, web-based GLSL and WGSL shader editor for creating and experimenting with fragment shaders in real-time. Built with SvelteKit, featuring multipass rendering, texture channels, and community shader sharing.

Check out the live demo: [shayders.ayfri.com](https://shayders.ayfri.com)

![Shayders editor with a live sunset shader next to its GLSL code](static/screenshots/editor.webp)

![Shayders home page with a live shader background](static/screenshots/home.webp)

## Features

### 🎨 Shader Editing
- **Real-time editing** with Monaco Editor (same as VS Code)
- **GLSL and WGSL tooling** - syntax highlighting, autocompletion, hover docs, rename (F2) and find usages (Shift+F12) across the tabs, inline errors with quick fixes and color pickers
- **Line probe** - click the eye next to a GLSL line, or press F9, to see its value on the canvas as a color, live: a negative number is red, pixels that never run the line show a checkerboard
- **WebGL 1, WebGL 2 and WebGPU** - a switch above the preview picks what runs the shader and converts the code between the two WebGL versions
- **Examples** - `/new?example=webgl`, `webgl2` or `webgpu` opens the shader the home page shows for that API
- **Sliders** - numbers and colors of the code become controls on their own, a comment names one and sets its range (`float size = 0.5; // Petal size [0, 2]`) or hides it (`// [hide]`), the `?` of the panel lists every form
- **Shadertoy import** - paste a `mainImage` shader and run it with its code untouched
- **Multipass rendering** - up to 8 offscreen buffers (`uBufferA` to `uBufferH`) plus a shared `Common` tab
- **Live preview** with screenshots, video recording and a render quality from 50% to the full screen resolution
- **Frame rate counter** - a click shows the frame time graph, the graphics card time of each buffer and what limits the frame rate

### 🎯 Built-in Uniforms
Access these uniforms in your shaders:
- `uAspect` (float) - Canvas aspect ratio
- `uDate` (vec4) - Current date (year, month, day, seconds since midnight with milliseconds)
- `uDeltaTime` (float) - Time since last frame
- `uFrameCount` (int) - Total frames rendered
- `uFrameRate` (float) - Current FPS
- `uMouse` (vec3) - Mouse position (x, y) and button state
- `uMouseDrag` (vec4) - Shadertoy's `iMouse`: position while dragging and where the last press happened
- `uMouseMove` (vec4) - Mouse look: total movement since the start, left and right buttons. A shader naming it captures the mouse on click, until Escape, and keeps the browser menu closed
- `uMouseWheel` (float) - Total wheel movement since the start, in notches. A shader naming it takes the wheel once the canvas is clicked, Ctrl + wheel still zooms
- `uResolution` (vec2) - Canvas resolution
- `uTime` (float) - Current time in seconds
- `uBufferA` to `uBufferH` (sampler2D) - Previous frame of each offscreen buffer, a buffer can read its own

### 🖼️ Texture Channels
- **8 texture channels** (`uChannel0` to `uChannel7`) for images, videos, webcam, keyboard or another buffer
- **Channel strip** - one thumbnail per used channel, plus the empty ones the code reads. A click opens its source, sampler settings and the line that reads it, a file dropped on the strip fills a channel
- **Keyboard** - Shadertoy's 256x3 texture, column = `keyCode`, rows: held, just pressed, toggled. Click the canvas to type into it
- Uploads to Cloudflare R2 for authenticated users, with worker-based image optimization and client-side validation
- Support for PNG, JPG, GIF, WebP, AVIF, MP4, and WebM files
- Automatic texture binding and sampling

### 🧪 WebGPU (experimental)
- **WGSL shaders** - the switch starts a WGSL version of the shader and keeps the GLSL code until you leave the page, translating one into the other isn't possible
- **Compute buffers** - "+ Compute" adds a buffer filled by a compute shader, which can write to any pixel
- **`/webgpu`** - lists every WebGPU and WGSL feature with what your device supports, next to live WGSL shaders, compute included
- Browsers without WebGPU show a message instead of the shader

### 🌐 Community Features
- **Shader sharing** - Publish, fork and discover community shaders
- **Playable shaders** - Visitors land on the picture with its sliders and can copy a link to their version, the code is one click away
- **Gallery** - `/gallery` lists every public shader, the home page shows the latest eight
- **Local drafts** - Without an account, Save keeps the shader in the browser and `/new` reopens it
- **Search** - Find shaders and creators
- **User profiles** - View shaders by author
- **Live previews** on shader cards
- **Authentication** with email verification and password reset

### 📱 Installable App
- **PWA** - Install Shayders from the browser, with shortcuts to a new shader and to search
- **Offline editor** - The home page and `/new` open offline once visited, app files are cached by a service worker

### 🚀 Performance
- **Lighter rendering** - 16-bit float buffers, no redraw while the picture can't change, gallery previews compiled in the background as you scroll
- **Thumbnail generation** for quick previews
- **Efficient multi-pass** rendering pipeline
- **Cloudflare Workers** deployment with edge-cached assets

## Technologies Used

- Built with [SvelteKit](https://svelte.dev/docs/kit/introduction) and [Svelte 5](https://svelte.dev/blog/svelte-5)
- Uses [Monaco Editor](https://microsoft.github.io/monaco-editor/) for code editing
- [PocketBase](https://pocketbase.io/) for database/backend services
- [Tailwind CSS](https://tailwindcss.com/) for styling
- [Lucide](https://lucide.dev/) for icons
- Inspired by Shadertoy

### Key Components

- **ShaderCanvas**: Canvas with its toolbar (name, API switch, fork) and the controls laid over the picture (quality, screenshot, video, fullscreen), drawn by `ShaderCanvasRuntime` (WebGL) or `WebGpuCanvasRuntime` (WebGPU)
- **GlslEditor**: Monaco-based editor with GLSL and WGSL language support
- **ChannelsPanel**: Texture channel management
- **BuiltinsPanel**: Uniform documentation and controls
- **ShaderPreview**: Live thumbnail generation for shader cards

## Development

```sh
bun install
bun run dev
```

- `bun run check` type-checks the app, the service worker in `src/service-worker` has its own `tsconfig.json`
- `bun run og-image` regenerates `static/og-image.png`
- The service worker only runs on production builds (`bun run build` then `bun run preview`)

### Environment Setup

- `PUBLIC_POCKETBASE_URL` - Your PocketBase instance URL, declared in `src/env.ts`

Shader assets live in the R2 bucket bound as `ASSETS_STORAGE` in `wrangler.toml`. Uploads go through `/api/upload-url` and files are served from the same origin by `/api/assets/*`, so the bucket needs neither public access nor CORS rules.

### R2 Asset Limits

The editor enforces these defaults for authenticated uploads:

- Images: `2 MB` max, `2048x2048` max, optimized/compressed in a worker before upload
- Videos: `10 MB` max, `1920x1080` max, `30 seconds` max
- Per-user storage quota: `50 MB`

## License

This project is licensed under the GNU General Public License v3.0 - see the [LICENSE](LICENSE) file for details.
