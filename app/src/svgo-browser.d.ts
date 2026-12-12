declare module "svgo/dist/svgo.browser.js" {
  export interface SvgoConfig {
    multipass?: boolean;
    floatPrecision?: number;
    plugins?: Array<string | { name: string; params?: Record<string, unknown> }>;
  }
  export function optimize(input: string, config?: SvgoConfig): { data: string };
}
