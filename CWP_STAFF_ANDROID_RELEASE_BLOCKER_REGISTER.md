# CWP Staff App 2.0 — Release Blocker Register (Pre-Phase 11)

**Date:** 2026-12-30  
**Repository:** `tusharsaraswat1988/CWPCUSTOMERDATA`

| ID | Area | Blocker | Severity | Required Action |
|---|---|---|---|---|
| **BLK-01** | Runtime UAT | 0 physical Android devices attached; no Android emulator image installed | High | Connect Android phone via USB (`adb devices`) or install `emulator` + system image to run Phase 3–7 runtime checks |
| **BLK-02** | Phase 8 FCM | Firebase `google-services.json` & FCM server credentials not configured | Medium | Owner supplies Firebase project config and tests push delivery |
| **BLK-03** | Phase 6 CameraX | Live CameraX viewfinder activity not yet wired to replace WebView `getUserMedia` inside APK | Medium | Implement CameraX `PreviewView` Activity + test on device camera/torch |
| **BLK-04** | Phase 11 Signing | Production release keystore & Play/internal distribution approval not yet provided | High | Owner authorizes signing keystore & production rollout after physical-device UAT |
