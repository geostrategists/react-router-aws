import type { APIGatewayProxyEvent } from "aws-lambda";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, it, expect } from "vitest";

import { htmlResponse, redirectResponse, invokeHandlerWithRRMock } from "./utils";

function apiGatewayV1Event(
  path: string,
  method = "GET",
  headers: Record<string, string> = {},
  domainName = "example.com",
): APIGatewayProxyEvent {
  return {
    requestContext: { httpMethod: method, domainName } as APIGatewayProxyEvent["requestContext"],
    path,
    queryStringParameters: {},
    headers: {
      Host: "example.com",
      "x-forwarded-proto": "https",
      ...headers,
    },
    body: null,
    isBase64Encoded: false,
  } as Partial<APIGatewayProxyEvent> as APIGatewayProxyEvent;
}

describe("API Gateway v1 request handling", () => {
  it("parses API Gateway v1 event", async () => {
    await invokeHandlerWithRRMock(
      "createAPIGatewayV1RequestHandler",
      (request) => {
        expect(request.url).toBe("https://example.com/test");
        expect(request.method).toBe("POST");
        expect(request.headers.get("x-custom-header")).toBe("a");
        return new Response("ok");
      },
      apiGatewayV1Event("/test", "POST", { "x-custom-header": "a" }),
    );
  });

  it("uses requestContext.domainName by default", async () => {
    await invokeHandlerWithRRMock(
      "createAPIGatewayV1RequestHandler",
      (request) => {
        expect(request.url).toBe("https://context.example.com/test");
        return new Response("ok");
      },
      apiGatewayV1Event("/test", "GET", { "x-forwarded-host": "forwarded.example.com" }, "context.example.com"),
    );
  });

  it("uses getHost to trust a forwarded header", async () => {
    await invokeHandlerWithRRMock(
      "createAPIGatewayV1RequestHandler",
      (request) => {
        expect(request.url).toBe("https://forwarded.example.com/test");
        return new Response("ok");
      },
      apiGatewayV1Event("/test", "GET", { "x-forwarded-host": "forwarded.example.com" }, "context.example.com"),
      { getHost: (event) => event.headers["x-forwarded-host"] },
    );
  });

  it("falls back to requestContext.domainName when getHost returns undefined", async () => {
    await invokeHandlerWithRRMock(
      "createAPIGatewayV1RequestHandler",
      (request) => {
        expect(request.url).toBe("https://context.example.com/test");
        return new Response("ok");
      },
      apiGatewayV1Event("/test", "GET", { "x-forwarded-host": "forwarded.example.com" }, "context.example.com"),
      { getHost: () => undefined },
    );
  });

  it("strips invalid characters from the host", async () => {
    await invokeHandlerWithRRMock(
      "createAPIGatewayV1RequestHandler",
      (request) => {
        expect(request.url).toBe("https://example.com:4444/test");
        return new Response("ok");
      },
      apiGatewayV1Event("/test", "GET", {}, "example.com:4444/invalid@chars"),
    );
  });
});

describe("API Gateway v1 response handling", () => {
  it("html without cookie", async () => {
    const res = await invokeHandlerWithRRMock(
      "createAPIGatewayV1RequestHandler",
      () => htmlResponse(),
      apiGatewayV1Event("/html"),
    );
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
      "createAPIGatewayV1RequestHandler",
      () => htmlResponse("a=1; Path=/"),
      apiGatewayV1Event("/html"),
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
    const res = await invokeHandlerWithRRMock(
      "createAPIGatewayV1RequestHandler",
      () => redirectResponse(),
      apiGatewayV1Event("/redir"),
    );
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
      "createAPIGatewayV1RequestHandler",
      () => redirectResponse("b=2; Path=/"),
      apiGatewayV1Event("/redir"),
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
      "createAPIGatewayV1RequestHandler",
      async (request) => {
        expect(Buffer.from(await request.arrayBuffer())).toStrictEqual(pngHeader);
        return new Response("ok");
      },
      {
        ...apiGatewayV1Event("/upload", "POST", { "content-type": "image/png" }),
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
        "createAPIGatewayV1RequestHandler",
        () => new Response(image, { headers: { "content-type": contentType } }),
        apiGatewayV1Event("/image"),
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
      "createAPIGatewayV1RequestHandler",
      () => new Response(text, { headers: { "content-type": "text/csv; charset=utf-8" } }),
      apiGatewayV1Event("/export.csv"),
    );
    expect(res).toStrictEqual({
      statusCode: 200,
      headers: { "content-type": "text/csv; charset=utf-8" },
      body: text,
      isBase64Encoded: false,
    });
  });
});
