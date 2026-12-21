// Runtime settings of the front end. Edit this file (or replace it at deploy time); no secrets here.
// apiBase: "/api" when the back-end shares the origin (local server, or one Vercel project with rewrites).
// Use a full URL such as "https://your-backend.vercel.app/api" when the back-end is a separate Vercel project.
window.APP_CONFIG = {
  hardwareNote: false, // Cloud Run has 4 vCPU: no "1 core" note under the mode list
  fallbackApiBase: "/api", // used when apiBase is unreachable, 404 or 5xx (not 429): same-origin Vercel compute, 1 CPU core
  apiBase: "https://ban-cat-solver-774323404592.asia-southeast1.run.app/api", // branch cloud-run-backend only: calculation on Google Cloud Run
};
