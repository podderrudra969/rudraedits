ty<p align="center">
  <img src="public/assets/readme/hero_banner.jpg" alt="Rudra Edits — Rudra Studio Banner" width="100%" />
</p>

<h3 align="center"><b>Edit together. Export sharper.</b></h3>

<p align="center">
  <img src="https://img.shields.io/badge/STACK-REACT_19_%2B_NODE-141418?style=for-the-badge&labelColor=0b0b0e&color=e63950" alt="Stack: React 19 and Node.js" />
  <img src="https://img.shields.io/badge/EXPORT-4K_%C2%B7_60FPS-141418?style=for-the-badge&labelColor=0b0b0e&color=d91c36" alt="Export: 4K 30fps" />
  <img src="https://img.shields.io/badge/SYNC-WEBSOCKETS-141418?style=for-the-badge&labelColor=0b0b0e&color=b91c32" alt="Sync: WebSockets" />
  <img src="https://img.shields.io/badge/LIVE-GITHUB_PAGES-141418?style=for-the-badge&labelColor=0b0b0e&color=e63950" alt="Live on GitHub Pages" />
</p>

<p align="center">
  <a href="https://podderrudra969.github.io/rudraedits/">
    <img src="https://img.shields.io/badge/OPEN-WEBSITE-141418?style=for-the-badge&labelColor=0b0b0e&color=e63950" alt="Website" />
  </a>
  <a href="#screenshots">
    <img src="https://img.shields.io/badge/VIEW-SCREENSHOTS-141418?style=for-the-badge&labelColor=0b0b0e&color=d91c36" alt="Screenshots" />
  </a>
  <a href="#features">
    <img src="https://img.shields.io/badge/EXPLORE-FEATURES-141418?style=for-the-badge&labelColor=0b0b0e&color=b91c32" alt="Features" />
  </a>
  <a href="#setup--deployment">
    <img src="https://img.shields.io/badge/GUIDE-SETUP-141418?style=for-the-badge&labelColor=0b0b0e&color=e63950" alt="Setup" />
  </a>
  <a href="#attribution--usage">
    <img src="https://img.shields.io/badge/READ-USAGE-141418?style=for-the-badge&labelColor=0b0b0e&color=d91c36" alt="Usage" />
  </a>
  <a href="#support">
    <img src="https://img.shields.io/badge/CONTACT-SUPPORT-141418?style=for-the-badge&labelColor=0b0b0e&color=b91c32" alt="Support" />
  </a>
</p>

> [!NOTE]
> **Rudra Studio** is the web-based editing suite, media vault, and client commissioning platform for **Rudra Edits**. It combines a live multi-track WebSocket timeline, client-side GPU video enhancement and export, byte-range asset streaming, chunked APK distribution, and order intake inside a single React + Express application. Live showcase: [podderrudra969.github.io/rudraedits](https://podderrudra969.github.io/rudraedits/).

> [!IMPORTANT]
> Full collaborative rooms, uploads, APK distribution, and order emails require a **Node.js 20+** runtime with disk access for `data/` and `storage/`. Static exports (such as GitHub Pages) automatically fall back to bundled showcase assets where server APIs are unavailable. High-efficiency video export uses **WebCodecs** with a `MediaRecorder` fallback in browsers without WebCodecs support.

---

## Screenshots

<p align="center">
  <img src="public/assets/readme/showcase_hero.jpg" alt="Rudra Studio — Collaborative Timeline" width="100%" />
</p>

<table>
  <tr>
    <td width="50%">
      <img src="public/assets/readme/card_enhance.jpg" alt="Optical Flow & 4K Clarity — 3-Pass GPU Enhancement" width="100%" />
    </td>
    <td width="50%">
      <img src="public/assets/readme/card_vault.jpg" alt="Media Vault & APK Hub — Byte-Range Streaming" width="100%" />
    </td>
  </tr>
  <tr>
    <td width="50%">
      <img src="public/assets/readme/card_showcase.jpg" alt="Featured Work & Motion Plates — Kuroroox Edit" width="100%" />
    </td>
    <td width="50%">
      <img src="public/assets/readme/card_workflow.jpg" alt="Orders, Reviews & Support — Client Workflow" width="100%" />
    </td>
  </tr>
</table>

<p align="center">
  <img src="public/assets/readme/bento_summary.jpg" alt="Packed with everything else — Rudra Studio Feature Summary" width="100%" />
</p>

---

## Features

### Showcase & Featured Commissions

- **Interactive WebGL hero.** Three.js background scene paired with a responsive showcase landing page (`/`), lazy-loaded color & motion plates, embedded reviews preview, and direct support entry points.
- **Featured Commission highlight.** Dedicated editorial showcase block for `"Custom Video Edit for Kuroroox" by Rudra Edits` (`1276×718`, `30fps`, `72.7s`) displayed inside both the landing page's Color & Motion section and the Cloud Vault.
- **Mobile-first layout.** Tuned responsive typography, aspect-ratio video frames, and balanced card spacing across phones, tablets, and desktop screens.

### Collaborative Timeline & Grading

- **Real-time multi-track editing.** Edit across `T1` titles, `V2` overlays, `V1` picture, and `A1` audio tracks synchronized across connected browsers over WebSockets (`/editor?room=<id>`).
- **Precision clip tools.** Trim and split clips directly on the timeline, toggle color grading presets and LUTs, and drop frame-accurate review comments tied to exact timestamps.
- **Fast transport controls.** Before/after comparison toggle (`B`) and keyboard playback controls (`Space`, `ArrowLeft`, `ArrowRight`).

### GPU Optical Flow & Export

- **3-pass WebGL pipeline.** Client-side enhancement engine (`src/lib/videoEnhanceEngine.ts`) running multi-scale optical flow motion estimation (Pass 0), bilaterally smoothed frame interpolation with 5-tap Catmull-Rom resampling and CAS (Pass 1), and 2-stage contour lock with 3-radius deconvolution (Pass 2).
- **User-selected export presets.** Target `720p 30fps`, `720p 60fps`, `1080p 30fps`, `1080p 60fps`, or `4K 30fps` using WebCodecs VP9/VP8 + `webm-muxer` with automatic `MediaRecorder` fallback.
- **Device-adaptive processing.** Automatically adjusts shader grid density, frame dimensions (aligned to multiples of 4), and encoder queue limits for smooth operation on both mobile devices and desktop GPUs.

### Cloud Vault & APK Hub

- **Searchable media library.** Store and preview video, image, and audio assets inside `/vault` with automatic client-side frame thumbnail extraction and one-click timeline insertion.
- **Byte-range streaming.** Smooth video scrubbing powered by HTTP `206` partial content responses (`/api/assets/:id/stream`).
- **Chunked APK distribution.** Dedicated APK section with multi-chunk binary uploads (`/api/apks/upload/init` → upload → `/complete`) and direct downloads for large packages.

### Orders, Reviews & Support

- **Client commissioning intake.** Submit custom edit briefs, desired output quality, and multi-file chunked attachments on `/orders`.
- **Automated inbox forwarding.** Server-side notifications route new orders via Resend, SMTP (`nodemailer`), or HTTPS webhook.
- **Protected studio routes.** Firebase Authentication and Firestore user profiles (`firestore.rules`) gate `/editor`, `/vault`, and `/reviews`, while `/`, `/orders`, `/support`, and `/s/:slug` remain publicly accessible.

---

## Setup & Deployment

### Prerequisites

- **Node.js 20+**
- **npm**

### Quick Start

```bash
git clone <enp-exaple-repo>
cd <repo-name>
npm install

```

The development server starts Express with Vite middleware attached on **port `3000`**.

### Build & Type-Check

```bash
npm run lint    # Type-check with tsc --noEmit
npm run build   # Bundle frontend assets to dist/
npm start       # Run server.ts directly with Node.js
```

### Environment Variables

| Variable | Required | Description |
| --- | --- | --- |
| `PORT` | No | Server port (defaults to `3000`). |
| `APP_URL` | No | Public deployment URL used for generated links and endpoints. |
| `CUSTOM_DOMAIN` | No | Primary site URL (defaults to `https://podderrudra969.github.io/rudraedits/`). |
| `GEMINI_API_KEY` | No | Optional key if using server-side Gemini features. |
| `RESEND_API_KEY` | No | Option A: Resend HTTPS API key for order notification emails. |
| `SMTP_HOST` | No | Option B: SMTP server host (e.g. `smtp.gmail.com`). |
| `SMTP_PORT` | No | Option B: SMTP port (defaults to `465`). |
| `SMTP_USER` | No | Option B: SMTP username. |
| `SMTP_PASS` | No | Option B: SMTP password or app password. |
| `SMTP_FROM` | No | Option B: Sender address for order notifications. |
| `ORDER_WEBHOOK_URL` | No | Option C: HTTPS webhook URL for forwarding submitted orders. |

### Reference

<details>
<summary><b>Client Routes</b></summary>

<br />

| Path | View | Auth Required |
| --- | --- | --- |
| `/` | Studio showcase and featured plates | No |
| `/editor` | Collaborative multi-track timeline (`?room=<id>`) | Yes |
| `/vault` | Media library and APK downloads | Yes |
| `/orders` | Editing task submission and file upload | No |
| `/reviews` | Customer reviews | Yes |
| `/support` | Support and contact | Yes |
| `/s/:slug` | Custom short link redirect | Yes |

</details>

<details>
<summary><b>API Reference</b></summary>

<br />

| Method | Endpoint | Purpose |
| --- | --- | --- |
| `GET` | `/api/health` | Health check |
| `GET` | `/api/assets` | List vault media assets |
| `POST` | `/api/assets` | Upload a media asset (`multipart/form-data`) |
| `GET` | `/api/assets/:id/stream` | Stream media with HTTP `206` byte-range support |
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

</details>

<details>
<summary><b>Project Structure</b></summary>

<br />

```text
.
├── server.ts                       # Express API, WebSocket room server, static/Vite host
├── vite.config.ts                  # Vite configuration
├── index.html                      # Document shell and metadata
├── firestore.rules                 # Firestore security rules
├── public/assets/aistudio/         # Bundled showcase videos and media
├── public/assets/readme/           # Branded README banners and showcase cards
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

</details>

<details>
<summary><b>Deployment Notes</b></summary>

<br />

- Full-stack hosting requires a Node.js runtime capable of persistent WebSockets and disk access for `data/` and `storage/` (or external storage for ephemeral environments).
- Static frontend builds can be exported via `/api/export/github-pages-site.zip` or `/api/export/infinityfree-site.zip`.
- Deploy Firestore rule updates with the Firebase CLI after modifying `firestore.rules`.

</details>

---

## Disclaimer

This repository powers the **Rudra Studio** web platform and showcase for **Rudra Edits**. Users uploading or editing media are responsible for ensuring they hold the rights to their source footage, music, and assets.

## Attribution & Usage

No open-source license file is currently attached to this repository. All **Rudra Edits** branding, showcase videos, client commission edits, and custom README graphics belong to **Rudra Edits**. Please contact the studio before reusing brand assets or published video edits.

- **Website:** [podderrudra969.github.io/rudraedits](https://podderrudra969.github.io/rudraedits/)
- **Email:** [podderrudra969@gmail.com](mailto:podderrudra969@gmail.com)
- **Instagram:** [@rudra_podder_](https://www.instagram.com/rudra_podder_?lqvp=bjRoNTlwb3NoMnE4)

---

<a id="support"></a>

<p align="center">
  <a href="https://podderrudra969.github.io/rudraedits/">
    <img src="public/assets/readme/support_banner.jpg" alt="Support Rudra Edits — Book a Custom Video Edit" width="90%" />
  </a>
</p>
