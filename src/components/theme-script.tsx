type Theme = "dark" | "light";

const STORAGE_KEY = "chaiui-theme";

/**
 * Sets the theme class before first paint. Must remain a Server Component
 * (no `'use client'`) so React 19 never warns about rendering `<script>` on the client.
 */
export function ThemeScript({
  defaultTheme = "dark",
  storageKey = STORAGE_KEY,
}: {
  defaultTheme?: Theme;
  storageKey?: string;
}) {
  const code = `(function(){try{var t=localStorage.getItem(${JSON.stringify(storageKey)});if(t!=='light'&&t!=='dark')t=${JSON.stringify(defaultTheme)};document.documentElement.classList.toggle('dark',t==='dark');document.documentElement.style.colorScheme=t}catch(e){}})()`;
  return <script dangerouslySetInnerHTML={{ __html: code }} />;
}
