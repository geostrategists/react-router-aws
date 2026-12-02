import { readableStreamToString } from "@react-router/node";

import { isBinaryType } from "../binaryTypes";

export interface EncodedResponseBody {
  body: string | undefined;
  isBase64Encoded: boolean;
}

// Mirrors @react-router/architect's `sendReactRouterResponse` (remix-run/react-router#15814):
// bodies with a known binary content type are base64-encoded; everything else is decoded as
// UTF-8 with a fatal decoder so binary bodies with an unlisted content type are not mangled,
// and a leading byte order mark is kept instead of being stripped by `Response.text()`.
export async function encodeResponseBody(nodeResponse: Response): Promise<EncodedResponseBody> {
  let isBase64Encoded = isBinaryType(nodeResponse.headers.get("Content-Type"));
  let body: string | undefined;

  if (nodeResponse.body) {
    if (isBase64Encoded) {
      body = await readableStreamToString(nodeResponse.body, "base64");
    } else {
      const bytes = Buffer.from(await nodeResponse.arrayBuffer());
      const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
      try {
        body = decoder.decode(bytes);
      } catch {
        body = bytes.toString("base64");
        isBase64Encoded = true;
      }
    }
  }

  return { body, isBase64Encoded };
}
