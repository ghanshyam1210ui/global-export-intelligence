# GEI paper interface

The Render startup script serves the previously published Cloudflare release from
`frontend/releases/paper`. This is a recovered Vite build, including all lazy page chunks
and the original paper texture. Its editable Figma-era source was absent from the hosting
branch. The relative API base stays at `/api` on the current host. No Worker or Railway
credentials are included. The login service error message is retained in the entry chunk.
The email field helper provides a specific message for a missing @ and clears on correction.

The source build in `frontend/dist` remains independent. Set `GEI_FRONTEND_RELEASE=source`
to use that build instead. To upgrade the recovered release, replace the complete directory
from a matching build, including the entry HTML, chunks and CSS, and preserve the validation
and login error behavior. Never mix Vite chunks from two releases.
