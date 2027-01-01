# Sign-in page and user guide

## Sign-in page

Beside the form, the page shows the journey of the goods in English or Gujarati, with the user guide in the same language. On a narrow screen the form is first and the steps are below it. The animation plays also where the system asks for less motion, so there is always a pause button. The choice stays in the browser.

The button at the top switches between a light and a dark theme. It starts light. **Only this page has a dark theme**; the application after sign-in is always light. Both choices stay in the browser.

The text is in `frontend/src/features/auth/guide-content.ts`.

## User guide

`frontend/public/guides/shopledgix-user-guide-en.pdf` and `-gu.pdf`. **Anybody who can reach the application can open them**, without signing in, so they show made-up data only.

The text is in [content.mjs](../user-guide/content.mjs) and the pictures in `docs/user-guide/images`. After a change, rebuild and commit the PDFs. This needs Chrome or Edge:

```bash
node docs/user-guide/build.mjs
```

The pictures are not taken by the script. Retake those of a screen that changed, with made-up data.

## Help contact

Optional. In `compose.env` of an installation:

```
SUPPORT_EMAIL=help@example.com
SUPPORT_WHATSAPP=+91 90000 00000
```

Write the WhatsApp number with its country code, and use no quotes or backslashes in either value. Restart the `web` service. Caddy answers `/support.json` with them. Without a value, and on the development server, the page shows no contact.

## To confirm

- The Gujarati wording, by somebody who reads Gujarati well.
