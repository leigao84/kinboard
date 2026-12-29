import { expect, test } from "@playwright/test";
import { createElement, type ReactNode } from "react";
import { NextIntlClientProvider } from "next-intl";
import { encode } from "uqr";
import en from "../messages/en.json";
import { codeFromHash, joinLink } from "../src/lib/join-link";
import { domRender, type DomRender } from "./helpers/dom-render";

/** The QR code for the next device: the join page with the family code behind the "#". */

test("the code is behind the #, so no request and no Referer carries it", () => {
  const link = new URL(joinLink("https://board.example:8443", "ABC123")!);
  expect(link.href).toBe("https://board.example:8443/join#code=ABC123");
  expect(link.pathname + link.search).toBe("/join");
  expect(codeFromHash(link.hash)).toBe("ABC123");
});

test("no link where another device could not open it, or without a real code", () => {
  for (const origin of ["http://localhost:3000", "http://127.0.0.1:3000", "http://[::1]:3000", "http://0.0.0.0", "tauri://localhost", "null", ""]) {
    expect(joinLink(origin, "ABC123"), origin).toBeNull();
  }
  expect(joinLink("http://192.168.1.20:3000", "ABC123")).toBe("http://192.168.1.20:3000/join#code=ABC123");
  for (const code of ["", "ABC12", "ABC1234", "abc123", "AB&x=1"]) expect(joinLink("https://board.example", code), code).toBeNull();
});

test("only a family code is read from an address", () => {
  expect(codeFromHash("#code=abc123")).toBe("ABC123");
  for (const hash of ["", "#", "#join", "#code=", "#code=ABC12", "#code=<b>123", "#ABC123"]) expect(codeFromHash(hash), hash).toBeNull();
});

test.describe("the picture", () => {
  let dom: DomRender;
  const { JoinQr, LinkQr } = require("../src/components/join-qr") as typeof import("../src/components/join-qr");
  const show = (node: ReactNode) => dom.render(createElement(NextIntlClientProvider, { locale: "en", messages: en, timeZone: "UTC" } as never, node));
  test.beforeEach(async () => void (dom = await domRender()));
  test.afterEach(async () => {
    await dom.render(null);
    dom.close();
  });

  test("is the link's own QR code, with white room around it", async () => {
    const link = joinLink("http://192.168.1.20:3000", "ABC123")!;
    await show(createElement(LinkQr, { link }));
    const { data, size } = encode(link, { ecc: "M", border: 4 });
    const svg = dom.document.querySelector("svg")!;
    expect(svg.getAttribute("viewBox")).toBe(`0 0 ${size} ${size}`);
    expect(svg.getAttribute("aria-label")).toBe("QR code for connecting another device");
    expect(svg.querySelector("path")!.getAttribute("d")!.match(/M/g)).toHaveLength(data.flat().filter(Boolean).length);
    expect([...data.slice(0, 4), ...data.map((row) => row.slice(0, 4))].flat().some(Boolean)).toBe(false);
  });

  test("on this computer's own address it says why there is none", async () => {
    await show(createElement(JoinQr, { code: "ABC123" }));
    expect(dom.document.querySelector("svg")).toBeNull();
    expect(dom.document.body.textContent).toContain("only this computer can reach");
  });
});
