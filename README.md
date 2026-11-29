This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.

## Email & newsletters

Admin → **Email** (`/admin/email`) is a complete newsletter stack:

- **Composer** (`/admin/email/designs/{id}`) — canvas editor for image newsletters: drag/resize with smart
  snapping guides, rulers and draggable guides, safe-area and fold lines, layers, alignment, undo/redo,
  brand background presets, templates, automatic 375px mobile layout with per-layer overrides, device previews
  (desktop, iPad, four phone widths, images-blocked, click areas) and live design checks.
- **Contacts, segments, campaigns** — import, tag, filter with a rule builder, send tests, schedule, approve,
  and track opens / clicks / unsubscribes / bounces.
- **REST API + MCP server** for AI agents — see [`docs/email-api.md`](docs/email-api.md) and
  [`docs/email-mcp.md`](docs/email-mcp.md) (generated from `lib/email/operations.ts` with `npm run docs:email`).

Setup: `npm run db:push`, set the email variables from `.env.example`, then follow the deployment checklist at
the end of `docs/email-api.md`.
