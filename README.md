<p align="center">
  <img src="public/assets/readme/hero_banner.jpg" alt="Rudra Edits — Rudra Studio Banner" width="100%" />
</p>

<h3 align="center"><b>Edit together. Export sharper.</b></h3>

<p align="center">
  <img src="https://img.shields.io/badge/STACK-REACT_19_%2B_NODE-141418?style=for-the-badge&labelColor=0b0b0e&color=e63950" alt="Stack: React 19 and Node.js" />
  <img src="https://img.shields.io/badge/EXPORT-4K_%C2%B7_60FPS-141418?style=for-the-badge&labelColor=0b0b0e&color=d91c36" alt="Export: 4K 60fps" />
  <img src="https://img.shields.io/badge/SYNC-WEBSOCKETS-141418?style=for-the-badge&labelColor=0b0b0e&color=b91c32" alt="Sync: WebSockets" />
  <img src="https://img.shields.io/badge/LIVE-GITHUB_PAGES-141418?style=for-the-badge&labelColor=0b0b0e&color=e63950" alt="Live on GitHub Pages" />
</p>

<p align="center">
  <a href="https://podderrudra969.github.io/rudraedits/">
    <img src="public/assets/readme/nav_website.png" alt="Website" height="28" />
  </a>
  &nbsp;
  <a href="#screenshots">
    <img src="public/assets/readme/nav_screenshots.png" alt="Screenshots" height="28" />
  </a>
  &nbsp;
  <a href="#features">
    <img src="public/assets/readme/nav_features.png" alt="Features" height="28" />
  </a>
  &nbsp;
  <a href="#setup--deployment">
    <img src="public/assets/readme/nav_setup.png" alt="Setup" height="28" />
  </a>
  &nbsp;
  <a href="#attribution--usage">
    <img src="public/assets/readme/nav_usage.png" alt="Usage" height="28" />
  </a>
  &nbsp;
  <a href="#support">
    <img src="public/assets/readme/nav_support.png" alt="Support" height="28" />
  </a>
</p>

> [!NOTE]
> **Rudra Studio** is the web-based editing suite, media vault, and client commissioning platform for **Rudra Edits**. It combines a live multi-track WebSocket timeline, client-side GPU video enhancement and export, byte-range asset streaming, chunked APK distribution, and order intake inside a single React + Express application. Live showcase: [podderrudra969.github.io/rudraedits](https://podderrudra969.github.io/rudraedits/).

> [!IMPORTANT]
> Full collaborative rooms, cloud uploads, APK distribution, and automated order forwarding run on the hosted studio backend. Static deployments (such as GitHub Pages) automatically serve the bundled showcase experience. High-efficiency video export uses **WebCodecs** with a `MediaRecorder` fallback in browsers without WebCodecs support.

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

- **Interactive WebGL hero.** Three.js background scene paired with a responsive showcase landing page, lazy-loaded color & motion plates, embedded reviews preview, and direct support entry points.
- **Featured Commission highlight.** Dedicated editorial showcase block for `"Custom Video Edit for Kuroroox" by Rudra Edits` (`1276×718`, `30fps`, `72.7s`) displayed inside both the Color & Motion section and the Cloud Vault.
- **Mobile-first layout.** Tuned responsive typography, aspect-ratio video frames, and balanced card spacing across phones, tablets, and desktop screens.

### Collaborative Timeline & Grading

- **Real-time multi-track editing.** Edit across `T1` titles, `V2` overlays, `V1` picture, and `A1` audio tracks synchronized across connected browsers over WebSockets.
- **Precision clip tools.** Trim and split clips directly on the timeline, toggle color grading presets and LUTs, and drop frame-accurate review comments tied to exact timestamps.
- **Fast transport controls.** Before/after comparison toggle (`B`) and keyboard playback controls (`Space`, `ArrowLeft`, `ArrowRight`).

### GPU Optical Flow & Export

- **3-pass WebGL pipeline.** Client-side enhancement engine running multi-scale optical flow motion estimation, bilaterally smoothed frame interpolation with 5-tap Catmull-Rom resampling and CAS, and 2-stage contour lock with 3-radius deconvolution.
- **User-selected export presets.** Target `720p 30fps`, `720p 60fps`, `1080p 30fps`, `1080p 60fps`, or `4K 30fps` using WebCodecs VP9/VP8 + `webm-muxer` with automatic `MediaRecorder` fallback.
- **Device-adaptive processing.** Automatically adjusts shader grid density, frame dimensions, and encoder queue limits for smooth operation on both mobile devices and desktop GPUs.

### Cloud Vault & APK Hub

- **Searchable media library.** Store and preview video, image, and audio assets inside the Cloud Vault with automatic client-side frame thumbnail extraction and one-click timeline insertion.
- **Byte-range streaming.** Smooth video scrubbing backed by partial-content media streaming.
- **Chunked APK distribution.** Dedicated APK section supporting large binary uploads and direct package downloads.

### Orders, Reviews & Support

- **Client commissioning intake.** Submit custom edit briefs, desired output quality, and media attachments directly from the Orders desk, with one-tap Instagram and Telegram brief redirection.
- **Automated studio notifications.** Submitted briefs generate a tracked Order ID and notify the studio automatically.
- **Protected workspace.** Authentication and role-based access control keep private editing rooms, vault management, and internal tools restricted while leaving the showcase, order intake, and support desk accessible.

---

## Setup & Deployment

### Studio Compatibility

| Requirement | Details |
| --- | --- |
| **Browsers** | Modern Chromium, Safari, or Firefox with WebGL enabled (WebCodecs recommended for 4K / 60fps export) |
| **Showcase Hosting** | Static web build hosted on GitHub Pages at [podderrudra969.github.io/rudraedits](https://podderrudra969.github.io/rudraedits/) |
| **Full Suite Mode** | React 19 + TypeScript frontend paired with a Node.js + WebSocket studio backend |
| **Devices** | Responsive interface adapted for mobile phones, tablets, and desktop displays |

### Platform Overview

<details>
<summary><b>Architecture Highlights</b></summary>

<br />

- **Frontend Stack:** React 19, TypeScript, Vite, Tailwind CSS, and Three.js WebGL scenes.
- **Media Engine:** Client-side WebGL multi-pass upscaling, optical flow frame interpolation, WebCodecs encoding, and `webm-muxer`.
- **Real-Time Sync:** WebSocket rooms keeping multi-user playheads, timeline cuts, and timestamped comments aligned.

</details>

<details>
<summary><b>Client Commissioning Flow</b></summary>

<br />

1. Open the Orders desk and enter your edit brief, quality preference, and reference footage.
2. Receive an instant tracked **Order ID** upon submission.
3. Tap the **Instagram** or **Telegram** logo to open a direct chat with your Order ID, query, and media links ready.

</details>

---

## Disclaimer

This repository powers the **Rudra Studio** web platform and showcase for **Rudra Edits**. Users uploading or editing media are responsible for ensuring they hold the rights to their source footage, music, and assets.

## Attribution & Usage

This website and its contents are protected under the proprietary license in [LICENSE.md](LICENSE.md). All **Rudra Edits** branding, showcase videos, client commission edits, and custom README graphics belong to **Rudra Edits**. Please contact the studio before reusing brand assets or published video edits.

- **Website:** [podderrudra969.github.io/rudraedits](https://podderrudra969.github.io/rudraedits/)
- **Email:** [podderrudra969@gmail.com](mailto:podderrudra969@gmail.com)
- **Instagram:** [@rudra_podder_](https://www.instagram.com/rudra_podder_?lqvp=bjRoNTlwb3NoMnE4)

---

<a id="support"></a>

<p align="center">
  <a href="https://github.com/rudrapodder">
    <img src="public/assets/readme/github_follow_profile.png" alt="Follow my main profile — GitHub @rudrapodder" height="36" />
  </a>
</p>

<p align="center">
  <a href="https://podderrudra969.github.io/rudraedits/">
    <img src="public/assets/readme/support_banner_allied.jpg" alt="Support Rudra Edits — Book a Custom Video Edit" width="90%" />
  </a>
</p>
