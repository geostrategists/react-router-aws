import type { ALBEvent } from "aws-lambda";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, it, expect } from "vitest";

import { htmlResponse, redirectResponse, invokeHandlerWithRRMock } from "./utils";

function albEvent(path: string, method = "GET", headers: Record<string, string> = {}): ALBEvent {
  return {
    requestContext: {} as ALBEvent["requestContext"],
    httpMethod: method,
    path,
    queryStringParameters: {},
    headers: {
      Host: "example.com",
      "x-forwarded-proto": "https",
      ...headers,
    },
    body: null,
    isBase64Encoded: false,
  };
}

describe("ALB request handling", () => {
  it("parses ALB event", async () => {
    await invokeHandlerWithRRMock(
      "createALBRequestHandler",
      async (request: Request) => {
        expect(request.url).toBe("https://example.com/test");
        expect(request.method).toBe("POST");
        expect(request.headers.get("x-custom-header")).toBe("a");
        return new Response("ok");
      },
      albEvent("/test", "POST", { "x-custom-header": "a" }),
    );
  });

  it("uses the Host header by default (ignoring x-forwarded-host)", async () => {
    await invokeHandlerWithRRMock(
      "createALBRequestHandler",
      async (request: Request) => {
        expect(request.url).toBe("https://example.com/test");
        return new Response("ok");
      },
      albEvent("/test", "GET", { "x-forwarded-host": "forwarded.example.com" }),
    );
  });

  it("strips invalid characters from the host", async () => {
    await invokeHandlerWithRRMock(
      "createALBRequestHandler",
      async (request: Request) => {
        expect(request.url).toBe("https://example.com:4444/test");
        return new Response("ok");
      },
      albEvent("/test", "GET", { Host: "example.com:4444/invalid@chars" }),
    );
  });

  it("uses getHost when provided", async () => {
    await invokeHandlerWithRRMock(
      "createALBRequestHandler",
      async (request: Request) => {
        expect(request.url).toBe("https://viewer.example.com/test");
        return new Response("ok");
      },
      albEvent("/test", "GET", {
        "x-forwarded-host": "forwarded.example.com",
        "x-trusted-host": "viewer.example.com",
      }),
      { getHost: (event) => event.headers?.["x-trusted-host"] },
    );
  });
});

describe("ALB response handling", () => {
  it("html without cookie", async () => {
    const res = await invokeHandlerWithRRMock("createALBRequestHandler", () => htmlResponse(), albEvent("/html"));

    expect(res).toStrictEqual({
      statusCode: 200,
      headers: {
        "content-type": "text/html",
      },
      body: "<html>ok</html>",
      isBase64Encoded: false,
    });
  });

  it("html with cookie", async () => {
    const res = await invokeHandlerWithRRMock(
      "createALBRequestHandler",
      () => htmlResponse("a=1; Path=/"),
      albEvent("/html"),
    );
    expect(res).toStrictEqual({
      statusCode: 200,
      headers: {
        "content-type": "text/html",
        "set-cookie": "a=1; Path=/",
      },
      body: "<html>ok</html>",
      isBase64Encoded: false,
    });
  });

  it("redirect without cookie", async () => {
    const res = await invokeHandlerWithRRMock("createALBRequestHandler", () => redirectResponse(), albEvent("/redir"));
    expect(res).toStrictEqual({
      statusCode: 302,
      headers: {
        location: "https://example.com/next",
      },
      body: "",
      isBase64Encoded: false,
    });
  });

  it("redirect with cookie", async () => {
    const res = await invokeHandlerWithRRMock(
      "createALBRequestHandler",
      () => redirectResponse("b=2; Path=/"),
      albEvent("/redir"),
    );
    expect(res).toStrictEqual({
      statusCode: 302,
      headers: {
        location: "https://example.com/next",
        "set-cookie": "b=2; Path=/",
      },
      body: "",
      isBase64Encoded: false,
    });
  });

  it("preserves binary request bodies", async () => {
    const pngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0xff]);
    await invokeHandlerWithRRMock(
      "createALBRequestHandler",
      async (request) => {
        expect(Buffer.from(await request.arrayBuffer())).toStrictEqual(pngHeader);
        return new Response("ok");
      },
      {
        ...albEvent("/upload", "POST", { "content-type": "image/png" }),
        body: pngHeader.toString("base64"),
        isBase64Encoded: true,
      },
    );
  });

  // examples from remix-run/react-router#15814
  it.each(["video/mp4", "image/x-icon", "Image/JPEG"])(
    "handles resource routes with binary data sent as %s",
    async (contentType) => {
      const image = await readFile(join(import.meta.dirname, "554828.jpeg"));
      const res = await invokeHandlerWithRRMock(
        "createALBRequestHandler",
        () => new Response(image, { headers: { "content-type": contentType } }),
        albEvent("/image"),
      );
      expect(res).toStrictEqual({
        statusCode: 200,
        headers: { "content-type": contentType },
        body: image.toString("base64"),
        isBase64Encoded: true,
      });
    },
  );

  it.each([
    ["utf-8 text", "caf\u00e9 \ud83d\udc4b"],
    ["a byte order mark", "\ufeffname,city\nZo\u00eb,Kyiv\n"],
  ])("handles resource routes with %s", async (_, text) => {
    const res = await invokeHandlerWithRRMock(
      "createALBRequestHandler",
      () => new Response(text, { headers: { "content-type": "text/csv; charset=utf-8" } }),
      albEvent("/export.csv"),
    );
    expect(res).toStrictEqual({
      statusCode: 200,
      headers: { "content-type": "text/csv; charset=utf-8" },
      body: text,
      isBase64Encoded: false,
    });
  });
});
