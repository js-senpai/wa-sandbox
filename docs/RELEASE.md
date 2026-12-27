# Release review

## Legal review

The proposed independent sandbox uses synthetic accounts and original branding. WhatsApp's terms contain restrictions on unauthorized analogous APIs and reverse engineering. Public release requires assessment of applicable contractual and intellectual-property law, name/mark clearance and a decision about the permitted compatibility scope.

- [WhatsApp terms](https://www.whatsapp.com/legal/terms-of-service)
- [EEA terms](https://www.whatsapp.com/legal/terms-of-service-eea)
- [Meta brand resources](https://www.meta.com/brand/resources/whatsapp/whatsapp-brand/)
- [IP policy](https://www.whatsapp.com/legal/ip-policy)
- [Business platform documentation](https://developers.facebook.com/documentation/business-messaging/whatsapp/overview)

The working name WA Sandbox is provisional. The project implements public-facing test contracts independently and avoids WhatsApp Web protocol access, real tokens, QR pairing, and real messaging. No assertion of official authorization is made.

## Checklist

- [ ] Independent legal review and brand clearance.
- [ ] Pin upstream library/API versions and complete behavior coverage matrix.
- [x] Install the npm tarball and Python wheel in a temporary directory and verify CLI/client interaction.
- [ ] Build and run the Docker image (Docker daemon unavailable in the development environment).
- [x] Chromium local-engine chat/reply/status checks at 1440 and 390 px. No horizontal overflow or page errors observed.
- [x] Static demo chat, status, reset and reduced-motion checks in Chromium.
- [x] Initial comparison of idle animation frame intervals in headless Chromium at 1440 × 900 (180 frames): WT mean 16.67 ms, p95 16.8 ms, no intervals >25 ms; TG mean 16.67 ms, p95 16.7 ms, no intervals >25 ms. This measured smoothness only; the final visual quality and performance under load still require review.
- [ ] Review dependency and package contents.
- [ ] Publish approved npm/PyPI release and Docker artifact.
- [ ] Deploy approved public site to Cloudflare Pages using site/dist.

## Local test-tool readiness

The published 0.1.3 baseline passed its GitHub release workflow. Verify the CI and registry status for each newer release; do not infer a published version from this checklist. The testing contract and outstanding reliability limits are recorded in [TESTING-READINESS.md](TESTING-READINESS.md). CI configuration for additional runtime versions is not evidence of passing jobs until those jobs run.
