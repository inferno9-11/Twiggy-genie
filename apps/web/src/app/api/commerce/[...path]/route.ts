import { NextRequest, NextResponse } from "next/server";

const COMMERCE_API_URL = (process.env.COMMERCE_API_URL ?? "http://localhost:4000").replace(
  /\/+$/,
  ""
);

async function proxyRequest(
  req: NextRequest,
  context: { params: Promise<{ path: string[] }> }
): Promise<NextResponse> {
  const { path } = await context.params;
  const targetUrl = new URL(`${COMMERCE_API_URL}/api/${path.join("/")}`);
  req.nextUrl.searchParams.forEach((value, key) => {
    targetUrl.searchParams.set(key, value);
  });

  const headers: Record<string, string> = {
    "Content-Type": "application/json"
  };
  const auth = req.headers.get("authorization");
  if (auth) {
    headers.Authorization = auth;
  }

  const hasBody = req.method !== "GET" && req.method !== "HEAD";
  const body = hasBody ? await req.text() : undefined;

  try {
    const upstream = await fetch(targetUrl.toString(), {
      method: req.method,
      headers,
      ...(body ? { body } : {})
    });
    const text = await upstream.text();
    return new NextResponse(text, {
      status: upstream.status,
      headers: { "Content-Type": upstream.headers.get("content-type") ?? "application/json" }
    });
  } catch (error) {
    return NextResponse.json(
      {
        error: {
          code: "COMMERCE_UNREACHABLE",
          message:
            error instanceof Error ? error.message : "Unable to reach Twiggy Commerce API"
        }
      },
      { status: 502 }
    );
  }
}

export const GET = proxyRequest;
export const POST = proxyRequest;
export const PATCH = proxyRequest;
export const DELETE = proxyRequest;
