declare module '*.css' {}

declare namespace JSX {
  interface IntrinsicElements {
    [elemName: string]: any;
  }
}

declare namespace React {
  export type FormEvent<T = any> = { preventDefault(): void; target: T; currentTarget: T };
}

declare module 'react' {
  export function createContext<T = any>(defaultValue: T): any;
  export function useContext<T = any>(ctx: any): T;
  export function useState<T = any>(init: T | (() => T)): [T, (next: T | ((prev: T) => T)) => void];
  export function useEffect(effect: () => void | (() => void), deps?: any[]): void;
  export function useCallback<T extends (...args: any[]) => any>(fn: T, deps: any[]): T;
  export function useMemo<T>(fn: () => T, deps: any[]): T;
  export function useRef<T = any>(init: T): { current: T };
  export function useId(): string;
  export function useSyncExternalStore<T>(subscribe: (callback: () => void) => () => void, getSnapshot: () => T, getServerSnapshot?: () => T): T;
  export function lazy<T = any>(factory: () => Promise<{ default: T }>): T;
  export function Suspense(props: { fallback?: any; children?: any }): any;
  export class Component<P = any, S = any> {
    props: P;
    state: S;
    constructor(props: P);
    setState(partial: Partial<S> | ((prev: S) => Partial<S>)): void;
  }
  export const StrictMode: any;
  export type FormEvent<T = any> = { preventDefault(): void; target: T; currentTarget: T };
  const ReactDefault: {
    Component: typeof Component;
    StrictMode: typeof StrictMode;
    Suspense: typeof Suspense;
    lazy: typeof lazy;
  };
  export default ReactDefault;
}

declare module 'react/jsx-runtime' {
  export const jsx: any;
  export const jsxs: any;
  export const Fragment: any;
}

declare module 'react-dom' {
  export function createPortal(children: any, container: Element | DocumentFragment, key?: string | null): any;
}

declare module 'react-dom/client' {
  export function createRoot(container: Element | null): { render(node: any): void };
}

declare module 'wouter' {
  export function Link(props: { href: string; className?: string; children?: any; [k: string]: any }): any;
  export function Route(props: { path?: string; component?: any; children?: any }): any;
  export function Router(props: { base?: string; children?: any }): any;
  export function Switch(props: { children?: any }): any;
  export function useLocation(): [string, (to: string) => void];
  export function useSearch(): string;
}

declare module '@tanstack/react-query' {
  export class QueryClient {
    constructor(config?: any);
    cancelQueries(opts?: { queryKey?: any[] }): Promise<void>;
    invalidateQueries(opts?: { queryKey?: any[] }): Promise<void>;
    clear(): void;
    setQueryData<T = any>(key: any[], data: T | ((previous: T | undefined) => T)): T | undefined;
  }
  export function QueryClientProvider(props: { client: QueryClient; children?: any }): any;
  export function useQuery<T = any>(opts: {
    queryKey: any[];
    queryFn: () => Promise<T>;
    enabled?: boolean;
    staleTime?: number;
    refetchInterval?: number | false;
    retry?: boolean | number;
  }): {
    data: T | undefined;
    isLoading: boolean;
    isPending: boolean;
    isSuccess: boolean;
    isError: boolean;
    error: Error | null;
    refetch: () => Promise<any>;
    dataUpdatedAt: number;
  };
  export function useQueryClient(): QueryClient;
}
