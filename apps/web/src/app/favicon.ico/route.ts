import { FAVICON_URL } from "@/lib/site-icons";

export function GET() {
  return new Response(null, {
    status: 308,
    headers: {
      Location: FAVICON_URL,
      "Cache-Control": "public, max-age=31536000, immutable",
    },
  });
}
