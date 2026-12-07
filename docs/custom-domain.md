# Custom domain for Dioramai

The site is on GitHub Pages: https://celechrom.github.io/kl-diorama/. To use your own domain:

1. **Buy the domain.** For a `.my` domain, use a MYNIC-accredited registrar. For `.com`, `.app` and others, any registrar.
2. **Set the DNS records** at the registrar:
   - Root domain (e.g. `dioramai.my`): four `A` records to the GitHub Pages addresses
     `185.199.108.153`, `185.199.109.153`, `185.199.110.153`, `185.199.111.153`.
   - `www`: a `CNAME` record to `celechrom.github.io`.
3. **Tell the build the domain.** GitHub → repository → Settings → Secrets and variables → Actions →
   Variables → New variable: name `CUSTOM_DOMAIN`, value `dioramai.my`. The Pages workflow then builds
   for the domain root (`VITE_BASE=/`) and writes `dist/CNAME`.
4. **Turn on the domain in Pages.** Settings → Pages → Custom domain: `dioramai.my` → Save. When the DNS
   check passes, select **Enforce HTTPS**.
5. Run the workflow again (Actions → Deploy to GitHub Pages → Run workflow), or push to `main`.

Nothing else changes: the flight relay (dioramai-relay.vercel.app) allows any origin, and the other live
APIs (data.gov.my, Open-Meteo) allow browser calls from any site.

To go back to the github.io address, delete the `CUSTOM_DOMAIN` variable and clear the Pages custom domain.
