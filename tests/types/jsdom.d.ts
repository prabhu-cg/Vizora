/** Only what the tests use of jsdom, which ships without type declarations. */
declare module "jsdom" {
  export class VirtualConsole {
    on(event: "jsdomError", listener: (error: Error) => void): this;
    on(event: string, listener: (...args: unknown[]) => void): this;
  }
  export class JSDOM {
    constructor(html?: string, options?: { runScripts?: "dangerously" | "outside-only"; pretendToBeVisual?: boolean; virtualConsole?: VirtualConsole });
    readonly window: Window & typeof globalThis & { document: Document };
  }
}
