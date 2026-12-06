<div align="center">
<img width="1200" height="475" alt="GHBanner" src="https://ai.google.dev/static/site-assets/images/share-ais-513315318.png" />
</div>

# 

This contains everything you need to run your app locally.


## Run Locally

**Prerequisites:**  Node.js


1. Install dependencies:
   `npm install`
2. Set the `GEMINI_API_KEY` in [.env.local](.env.local) to your API key
3. Run the app:
   `npm run dev`

## GitHub Pages

The `main` branch deploys the Vite build to GitHub Pages through GitHub Actions. In the repository settings, set **Pages → Build and deployment → Source** to **GitHub Actions**. The published frontend is available at https://clintonweisei09.github.io/updated/.

GitHub Pages hosts only the static frontend; it does not run the Express server in `server.ts`. Deploy that server separately for backend-dependent features, and add `clintonweisei09.github.io` to Firebase Authentication's authorized domains for Google sign-in.
