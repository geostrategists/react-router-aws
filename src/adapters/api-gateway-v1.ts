import type { APIGatewayProxyEvent, APIGatewayProxyEventHeaders, APIGatewayProxyResult } from "aws-lambda";
import { URLSearchParams } from "url";

import { resolveHost } from "./host";
import type { GetHostFunction, ReactRouterAdapter } from "./index";
import { encodeResponseBody } from "./response-body";

function createReactRouterRequestAPIGatewayV1(
  event: APIGatewayProxyEvent,
  getHost?: GetHostFunction<APIGatewayProxyEvent>,
): Request {
  const rawHost = getHost?.(event) ?? event.requestContext.domainName;
  const host = resolveHost(rawHost);
  const scheme = event.headers["x-forwarded-proto"] || "http";

  const rawQueryString = new URLSearchParams(event.queryStringParameters as Record<string, string>).toString();
  const search = rawQueryString.length > 0 ? `?${rawQueryString}` : "";
  const url = new URL(event.path + search, `${scheme}://${host}`);

  // Note: No current way to abort these for AWS, but our router expects
  // requests to contain a signal, so it can detect aborted requests
  const controller = new AbortController();

  return new Request(url.href, {
    method: event.requestContext.httpMethod,
    headers: createReactRouterHeadersAPIGatewayV1(event.headers),
    signal: controller.signal,
    body: event.body && event.isBase64Encoded ? Buffer.from(event.body, "base64") : event.body || undefined,
  });
}

function createReactRouterHeadersAPIGatewayV1(requestHeaders: APIGatewayProxyEventHeaders): Headers {
  const headers = new Headers();

  for (const [header, value] of Object.entries(requestHeaders)) {
    if (value) {
      headers.append(header, value);
    }
  }

  return headers;
}

async function sendReactRouterResponseAPIGatewayV1(nodeResponse: Response): Promise<APIGatewayProxyResult> {
  const { body, isBase64Encoded } = await encodeResponseBody(nodeResponse);

  return {
    statusCode: nodeResponse.status,
    headers: Object.fromEntries(nodeResponse.headers.entries()),
    body: body || "",
    isBase64Encoded,
  };
}

export type ApiGatewayV1Adapter = ReactRouterAdapter<APIGatewayProxyEvent, APIGatewayProxyResult>;

export const apiGatewayV1Adapter: ApiGatewayV1Adapter = {
  wrapHandler: (handler) => (e) => handler(e),
  createReactRouterRequest: createReactRouterRequestAPIGatewayV1,
  sendReactRouterResponse: sendReactRouterResponseAPIGatewayV1,
};
