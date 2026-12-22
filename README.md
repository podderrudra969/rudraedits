# Rudra Studio

Web-based video editing suite, media vault, and client commissioning platform for **Rudra Edits**. Combines a real-time collaborative WebSocket timeline, client-side GPU video enhancement and export, byte-range asset streaming, chunked APK distribution, and order management under a single Express + React application.

## Overview

- **Live Showcase (`/`):** Three.js WebGL background experience with lazy-loaded motion plates, featured commission display, embedded reviews preview, and support entry points.
- **Collaborative Timeline (`/editor`):** Multi-track editor (`T1` titles, `V2` overlays, `V1` picture, `A1` audio) synchronized across connected browsers over WebSockets. Includes clip trimming, splitting, color grading presets, LUT selection, frame-accurate review comments, before/after toggle (`B`), and keyboard transport (`Space`, `ArrowLeft`, `ArrowRight`).
- **GPU Enhancement & Export Engine:** Client-side WebGL 3-pass pipeline (`src/lib/videoEnhanceEngine.ts`) running multi-scale optical flow motion estimation, bilaterally smoothed frame interpolation, 5-tap Catmull-Rom resampling, and multi-radius edge sharpening. Export targets `720p`, `1080p`, or `4K` at `30fps` or `60fps` via WebCodecs + `webm-muxer` (with MediaRecorder fallback) and adapts shader grids and encoder queue depth to mobile vs. desktop hardware.
- **Cloud Vault (`/vault`):** Searchable library for video, image, and audio assets backed by HTTP `206` byte-range streaming, client-side frame thumbnail capture, direct timeline insertion, and a dedicated APK distribution section with chunked uploads for large binaries.
- **Order Intake (`/orders`):** Client brief submission with multi-file chunked uploads and server-side email/webhook forwarding to the studio inbox.
- **Reviews & Support (`/reviews`, `/support`):** Customer review portal and direct contact workflow.
- **Access Control:** Firebase Authentication and Firestore user profiles gate protected studio routes (`/editor`, `/vault`, `/reviews`).

## Stack

| Layer | Technologies |
| --- | --- |
| Frontend | React 19, TypeScript, Vite 8, Tailwind CSS 4, Three.js, Motion, Lucide |
| Video Pipeline | WebGL / GLSL (3-pass enhancement & optical flow), WebCodecs, `webm-muxer`, OfflineAudioContext |
| Auth & Profiles | Firebase Authentication, Cloud Firestore (`firestore.rules`) |
| Backend | Node.js, Express 4, `ws` (WebSockets), `multer`, `jszip`, `nodemailer` |
| Persistence | Local JSON database (`data/studio-state.json`) and file storage (`storage/uploads`, `storage/apks`) |

## Project Structure

```text
.
├── server.ts                       # Express API, WebSocket room server, static/Vite host
├── vite.config.ts                  # Vite configuration
├── index.html                      # Document shell and metadata
├── firestore.rules                 # Firestore security rules
├── public/assets/aistudio/         # Bundled studio showcase videos and media
├── data/                           # Persisted studio state (studio-state.json)
├── storage/                        # Uploaded media and APK storage
└── src/
    ├── App.tsx                     # Client router, auth gating, layout shell
    ├── index.css                   # Tailwind entry and showcase styles
    ├── types/studio.ts             # Shared TypeScript interfaces
    ├── hooks/useStudioSocket.ts    # WebSocket room sync and fallback seed state
    ├── components/
    │   ├── LandingView.tsx         # Showcase landing page & featured commission
    │   ├── EditorWorkspace.tsx     # Multi-track timeline & export controller
    │   ├── CloudVaultView.tsx      # Asset browser, inspector, and APK manager
    │   ├── CustomerOrderView.tsx   # Project brief and chunked upload form
    │   ├── CustomerReviewsView.tsx # Reviews view
    │   ├── SupportView.tsx         # Support page
    │   ├── AuthModal.tsx           # Sign-in modal
    │   └── TopNav.tsx              # Header navigation
    └── lib/
        ├── videoEnhanceEngine.ts   # Device profiling, 3-pass GLSL enhance & codec probing
        ├── sanctuaryEngine.ts      # Landing page WebGL scene controller
        ├── firebase.ts             # Firebase client initialization & profile helpers
        ├── api.ts                  # API / media / WebSocket URL helpers
        ├── videoThumbnail.ts       # Offscreen video frame thumbnail extractor
        └── timecode.ts             # Timecode and byte formatting utilities
```

## Getting Started

### Prerequisites

- Node.js 20+
- npm

### Installation

```bash
git clone <your-repo-url>
cd <your-repo-name>
npm install
```

### Environment Variables

Copy `.env.example` to `.env` and fill in the values you need:

```bash
cp .env.example .env
```

| Variable | Required | Description |
| --- | --- | --- |
| `PORT` | No | Server port (defaults to `3000`). |
| `APP_URL` | No | Public deployment URL used for generated links and endpoints. |
| `CUSTOM_DOMAIN` | No | Primary custom domain (defaults to `https://rudraedits.infinityfree.io`). |
| `GEMINI_API_KEY` | No | Optional key if using server-side Gemini features. |
| `RESEND_API_KEY` | No | Option A: Resend HTTPS API key for order notification emails. |
| `SMTP_HOST` | No | Option B: SMTP server host (e.g. `smtp.gmail.com`). |
| `SMTP_PORT` | No | Option B: SMTP port (defaults to `465`). |
| `SMTP_USER` | No | Option B: SMTP username. |
| `SMTP_PASS` | No | Option B: SMTP password or app password. |
| `SMTP_FROM` | No | Option B: Sender address for order notifications. |
| `ORDER_WEBHOOK_URL` | No | Option C: HTTPS webhook URL for forwarding submitted orders. |

### Development

Starts the Express server with Vite middleware attached on port `3000`:

```bash
npm run dev
```

### Production Build & Check

```bash
npm run lint    # Type-check with tsc --noEmit
npm run build   # Build frontend bundle to dist/
npm start       # Run server.ts directly with Node.js
```

## Client Routes

| Path | View | Auth Required |
| --- | --- | --- |
| `/` | Studio showcase and featured plates | No |
| `/editor` | Collaborative multi-track timeline (`?room=<id>`) | Yes |
| `/vault` | Media library and APK downloads | Yes |
| `/orders` | Editing task submission and file upload | No |
| `/reviews` | Customer reviews | Yes |
| `/support` | Support and contact | No |
| `/s/:slug` | Custom short link redirect | No |

## API Reference

| Method | Endpoint | Purpose |
| --- | --- | --- |
| `GET` | `/api/health` | Health check |
| `GET` | `/api/assets` | List vault media assets |
| `POST` | `/api/assets` | Upload a media asset (`multipart/form-data`) |
| `GET` | `/api/assets/:id/stream` | Stream media with HTTP byte-range support |
| `DELETE` | `/api/assets/:id` | Delete a non-default media asset |
| `GET` | `/api/apks` | List available APK files |
| `POST` | `/api/apks/upload/init` | Initialize a chunked APK upload |
| `POST` | `/api/apks/upload/:uploadId/complete` | Finalize a chunked APK upload |
| `GET` | `/api/apks/:id/download` | Download an APK package |
| `DELETE` | `/api/apks/:id` | Delete an uploaded APK |
| `GET` | `/api/rooms/:roomId` | Fetch persisted state for an editing room |
| `GET` | `/api/orders` | List submitted editing orders |
| `POST` | `/api/uploads/chunk` | Upload a binary chunk (`application/octet-stream`) |
| `POST` | `/api/orders` | Submit a new order with attachments |
| `PATCH` | `/api/orders/:orderId` | Update order status |
| `POST` | `/api/orders/:orderId/resend` | Resend order notification email |
| `DELETE` | `/api/orders/:orderId` | Delete an order |
| `GET/POST/DELETE` | `/api/links` | Manage short redirect links |
| `GET/POST/PATCH/DELETE` | `/api/domains` | Manage custom domain entries |
| `GET` | `/api/export/github-pages-site.zip` | Download static bundle for GitHub Pages |
| `GET` | `/api/export/infinityfree-site.zip` | Download static bundle for InfinityFree |

## Deployment Notes

- Full-stack hosting requires a Node.js runtime capable of persistent WebSockets and disk access for `data/` and `storage/` (or external storage if deploying ephemerally).
- Static frontend builds can be exported via `/api/export/github-pages-site.zip` or `/api/export/infinityfree-site.zip`. In static mode, client views fall back to bundled showcase assets where server APIs are unavailable.
- Deploy Firestore rule updates with the Firebase CLI after modifying `firestore.rules`.

## Contact

- Email: `podderrudra969@gmail.com`
- Instagram: [@rudra_podder_](https://www.instagram.com/rudra_podder_?lqvp=bjRoNTlwb3NoMnE4)
- Site: [rudraedits.infinityfree.io](https://rudraedits.infinityfree.io)
