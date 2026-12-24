# Media Share Comms — Arch Linux / AUR Packaging

Native Arch Linux package linked against system **`webkit2gtk-4.1`**, **`gtk-layer-shell`**, and Mesa/NVIDIA drivers — eliminates the ghosting caused by the old `ubuntu-22.04` WebKitGTK bundled inside the AppImage (~13 MB binary instead of ~146 MB).

## Build & Install Locally

```bash
cd packaging/aur
updpkgsums            # optional: replace SKIP with real sha256sum of v<pkgver>.tar.gz
makepkg -si
```

## Updating for a New Release (AUR Workflow)

1. Bump `pkgver` (and reset `pkgrel=1`) in `PKGBUILD`.
2. Run `updpkgsums` to fetch and record the real SHA-256 checksum of the GitHub release tarball.
3. Regenerate `.SRCINFO`:
   ```bash
   makepkg --printsrcinfo > .SRCINFO
   ```
4. Test build (`makepkg -cf` or clean chroot `extra-x86_64-build`).
5. Push `PKGBUILD` and `.SRCINFO` to the AUR git remote.
