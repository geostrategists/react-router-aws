import { readableStreamToString } from "@react-router/node";

import { isBinaryType } from "../binaryTypes";

export interface EncodedResponseBody {
  body: string | undefined;
  isBase64Encoded: boolean;
}

export async function encodeResponseBody(nodeResponse: Response): Promise<EncodedResponseBody> {
  const isBase64Encoded = isBinaryType(nodeResponse.headers.get("Content-Type"));
  let body: string | undefined;

  if (nodeResponse.body) {
    if (isBase64Encoded) {
      body = await readableStreamToString(nodeResponse.body, "base64");
    } else {
      body = await nodeResponse.text();
    }
  }

  return { body, isBase64Encoded };
}
