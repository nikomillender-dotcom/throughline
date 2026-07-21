// Minimal ambient Deno type shim, used ONLY for a local `tsc --noEmit`
// syntax/type pass during development (no Deno runtime is available in this
// build environment, and no live Supabase project exists to actually
// execute these functions). This is NOT shipped to Deno Deploy; the real
// Deno runtime provides its own richer, correct types. This shim exists
// solely so basic typos and shape errors in the four Edge Functions can be
// caught statically rather than not at all. See backend/supabase/README.md
// for the honest "reasoned, not executed" scope of this check.

declare namespace Deno {
  function serve(handler: (req: Request) => Response | Promise<Response>): void;
  const env: {
    get(key: string): string | undefined;
  };
}

declare module "https://esm.sh/@supabase/supabase-js@2" {
  export interface SupabaseClient {
    from(table: string): any;
    rpc(fn: string, args?: Record<string, unknown>): any;
    auth: {
      admin: {
        updateUserById(id: string, attrs: Record<string, unknown>): Promise<any>;
        signOut(id: string, scope?: string): Promise<any>;
        getUserById(id: string): Promise<any>;
      };
    };
    storage: {
      from(bucket: string): {
        upload(path: string, body: unknown, opts?: Record<string, unknown>): Promise<any>;
        remove(paths: string[]): Promise<any>;
      };
    };
  }
  export function createClient(url: string, key: string, opts?: Record<string, unknown>): SupabaseClient;
}
