# Third-Party Notices & Attributions

Atelier Canvas incorporates, adapts, references, or downloads on demand the following third-party open-source software, assets, and community repositories. We gratefully acknowledge all original authors and contributors. Each component retains its own license and copyright terms.

---

## 1. Embedded Engines, Artwork & Code Components

### PhotoCraft (`public/photocraft/`, `scripts/photocraft/`)
- **Author / Organization**: @storytold / ArtCraft Team and PhotoCraft contributors
- **Repository**: https://github.com/storytold/photocraft (pinned `v0.20.2`, commit `7c12f647150f8e7b2e07718f7993b1fcaa57fefe`)
- **License**: MIT OR Apache-2.0 (`public/photocraft/LICENSE-MIT`, `public/photocraft/LICENSE-APACHE`)
- **Full Upstream Attribution**: See `public/photocraft/NOTICE` and `public/photocraft/ATTRIBUTION.md`, which include attributions for:
  - @storytold — https://github.com/storytold/egui & https://github.com/storytold/craft-fonts
  - @rsms — https://github.com/rsms/inter (SIL OFL 1.1)
  - @JetBrains — https://github.com/JetBrains/JetBrainsMono (SIL OFL 1.1)
  - @lucide-icons — https://github.com/lucide-icons/lucide (ISC)
  - @feathericons — https://github.com/feathericons/feather (MIT)
  - @ShiqiYu — https://github.com/ShiqiYu/libfacedetection (BSD-3-Clause)
  - @jslegers — https://github.com/jslegers/emoji-icon-font (MIT)
  - @PolyMeilex — https://github.com/PolyMeilex/sctk-adwaita (MIT)
  - @altercation — https://github.com/altercation/solarized (MIT)
  - @google — https://github.com/google/fonts (Noto Sans SC, SIL OFL 1.1)
  - Additional format/test/reference attributions documented in `public/photocraft/ATTRIBUTION.md` (@AcademySoftwareFoundation/openexr, @Agamnentzar/ag-psd, @psd-tools/psd-tools, @tbraun96/heic-rs, @bigcat88/pillow_heif, etc.).
- **Notice**: PhotoCraft is an independent open-source editor and is not Adobe Photoshop.

### Procedural Terrains (`third_party/procedural-terrains/`, `public/tools/procedural-terrains/`, `src/features/terrainEditor/`)
- **Author**: @ZyFou
- **Repository**: https://github.com/ZyFou/ProceduralTerrains (v2.0.1, commit `19be21b72e210851a822cd2b5725b40744206cc0`)
- **License**: MIT (`third_party/procedural-terrains/LICENSE`)
- **Companion Geocoding Service**: @komoot — https://github.com/komoot/photon (Apache-2.0)

### DeepSeek-Bot Character Artwork (`public/third-party/ds-bot/`)
- **Author**: @Fei2411 and DS Bot contributors
- **Repository**: https://github.com/Fei2411/DeepSeek-Bot (commit `ae63b45c0d0e75b5f59fc3042b5043761ee41391`)
- **License**: Apache-2.0 (`public/third-party/ds-bot/LICENSE.txt`, `public/third-party/ds-bot/NOTICE.txt`)

### Lobe Icons & Cherry Studio Provider Icons (`src/features/apiAccess/logos/`)
- **Lobe Icons**: @lobehub — https://github.com/lobehub/lobe-icons (`@lobehub/icons-static-png` 1.97.1, MIT — `src/features/apiAccess/logos/LOBE-ICONS-LICENSE`)
- **Cherry Studio**: @CherryHQ — https://github.com/CherryHQ/cherry-studio (Apache-2.0 — `src/features/apiAccess/logos/CHERRY-STUDIO-LICENSE`)
- See `src/features/apiAccess/logos/SOURCES.md` for asset-level details.

### Spine Runtimes (`@esotericsoftware/spine-webgl`, `public/licenses/spine-runtimes.txt`)
- **Author**: Esoteric Software LLC
- **License**: Spine Runtimes License Agreement (`public/licenses/spine-runtimes.txt`). Each user of derivative products incorporating the Spine Runtimes must obtain their own Spine Editor license, and all redistributions must preserve the copyright and license notice.

---

## 2. Architecture, Algorithm & On-Demand Runtime References

| Repository | Author / Org | Usage in Atelier Canvas | License |
| --- | --- | --- | --- |
| https://github.com/deepseek-ai/deepseek-harness | @deepseek-ai | Reference preset & plugin architecture (`src/utils/sessionHarnessUpstream.ts`) | MIT |
| https://github.com/shitagaki-lab/see-through | @shitagaki-lab | Character layer decomposition model (`src/features/seeThrough/`) | See upstream |
| https://github.com/jtydhr88/ComfyUI-See-through | @jtydhr88 | Local See-through ComfyUI node manifest (`src-tauri/src/local_models/see_through_manifest.json`) | See upstream |
| https://github.com/jtydhr88/ComfyUI-qwenmultiangle | @jtydhr88 | Qwen multi-angle 3D camera parameter reference (`src/utils/qwenMultiangleCamera.ts`) | See upstream |
| https://github.com/Comfy-Org/ComfyUI | @Comfy-Org | On-demand local upscale workflow engine (`src-tauri/src/local_models/upscale_manifest.json`) | GPL-3.0 |
| https://github.com/xinntao/Real-ESRGAN | @xinntao | On-demand local upscale models & Vulkan binary (`upscale_manifest.json`) | BSD-3-Clause |
| https://github.com/city96/ComfyUI-GGUF | @city96 | On-demand GGUF node for local upscale (`upscale_manifest.json`) | Apache-2.0 |
| https://github.com/ssitu/ComfyUI_UltimateSDUpscale | @ssitu | On-demand tiled upscale node (`upscale_manifest.json`) | GPL-3.0 |
| https://github.com/Coyote-A/ultimate-upscale-for-automatic1111 | @Coyote-A | On-demand tiled upscale core (`upscale_manifest.json`) | GPL-3.0 |
| https://github.com/KnifeLemon/Filee | @KnifeLemon | On-demand local file conversion binary (`electron/file-convert-worker.mjs`) | See upstream |
| https://github.com/GyanD/codexffmpeg | @GyanD | On-demand FFmpeg audio/video binary (`electron/file-convert-worker.mjs`) | GPL / LGPL |
| https://github.com/ip7z/7zip | @ip7z | On-demand 7zr archive extractor (`src-tauri/src/local_models/`) | LGPL / BSD |
| https://github.com/ARahim3/DigUp | @ARahim3 | On-demand local asset search binary (`src-tauri/src/material_search/install.rs`) | See upstream |
| https://github.com/ggml-org/llama.cpp | @ggml-org | Local LLM runtime integration (`src/features/apiAccess/LocalLlmProviderCard.tsx`) | MIT |
| https://github.com/ollama/ollama | @ollama | Local LLM preset (`src/features/apiAccess/providerPresets.json`) | MIT |
| https://github.com/YahiaAngelo/Film-Luts | @YahiaAngelo | Film LUT catalog (`src/utils/lutFilmCatalog.ts`) | See upstream |
| https://github.com/CookSleep/gpt_image_playground | @CookSleep | Declarative `submit/poll/result` custom model mapping inspiration (`src/config/CUSTOM_MODELS.md`) | See upstream |
| https://github.com/K-Dense-AI/claude-scientific-skills | @K-Dense-AI | Skill creator reference example (`src/config/skillCreatorPrompt.ts`) | See upstream |

---

## 3. Inspiration Library Community GitHub Sources (`src/features/inspiration/`)

| Repository | Author / Org | License / Usage Terms |
| --- | --- | --- |
| https://github.com/YouMind-OpenLab/awesome-seedance-2-prompts | @YouMind-OpenLab | CC BY 4.0 |
| https://github.com/YouMind-OpenLab/awesome-gpt-image-2 | @YouMind-OpenLab | CC BY 4.0 |
| https://github.com/YouMind-OpenLab/awesome-nano-banana-pro-prompts | @YouMind-OpenLab | CC BY 4.0 |
| https://github.com/YouMind-OpenLab/awesome-gemini-3-prompts | @YouMind-OpenLab | CC BY 4.0 |
| https://github.com/YouMind-OpenLab/awesome-grok-imagine-prompts | @YouMind-OpenLab | CC BY 4.0 |
| https://github.com/glidea/banana-prompt-quicker | @glidea | MIT |
| https://github.com/freestylefly/awesome-gpt-image-2 | @freestylefly | MIT |
| https://github.com/ZeroLu/awesome-gpt-image | @ZeroLu | MIT |
| https://github.com/ZeroLu/awesome-nanobanana-pro | @ZeroLu | See upstream repository |
| https://github.com/PicoTrex/Awesome-Nano-Banana-images | @PicoTrex | Apache-2.0 |
| https://github.com/anhao/ai-pose-gallery-zh | @anhao | Code MIT; images & source pose data belong to original author (non-commercial use only) |
| https://github.com/yang0/handraw-style | @yang0 | Retain attribution to @yang0 and https://github.com/yang0/handraw-style |
