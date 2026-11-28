# aquaslop

## Publish on GitHub Pages

This repository is configured to publish the site at:

**https://aquaslopper.github.io/aquaslop/**

To enable it:

1. Push/merge the changes to the repository's `main` branch.
2. On GitHub, open **Settings → Pages**.
3. Under **Build and deployment → Source**, choose **GitHub Actions**.
4. Open the repository's **Actions** tab and wait for **Deploy website to GitHub Pages** to finish successfully.
5. Visit the URL above. Later pushes to `main` will redeploy it automatically.

To build locally, run `npm ci` and `npm run build`; the generated site is in `dist/`.
