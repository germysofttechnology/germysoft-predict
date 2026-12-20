import type { Config } from "tailwindcss";
import animate from "tailwindcss-animate";

/**
 * Tokens de design GermySoft-Predict.
 * Les couleurs passent par des variables CSS (voir src/index.css)
 * pour basculer entre mode sombre (par défaut) et mode clair.
 */
export default {
  darkMode: ["class"],
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    container: { center: true, padding: "1.5rem" },
    extend: {
      fontFamily: {
        sans: ["'Geist Variable'", "Inter", "system-ui", "sans-serif"],
      },
      colors: {
        border: "hsl(var(--border))",
        input: "hsl(var(--input))",
        ring: "hsl(var(--ring))",
        background: "hsl(var(--background))",
        foreground: "hsl(var(--foreground))",
        panel: {
          DEFAULT: "hsl(var(--panel))",
          raised: "hsl(var(--panel-raised))",
        },
        link: "hsl(var(--link, var(--primary)))",
        "destructive-text": "hsl(var(--destructive-text, var(--destructive)))",
        primary: {
          DEFAULT: "hsl(var(--primary))",
          foreground: "hsl(var(--primary-foreground))",
        },
        muted: {
          DEFAULT: "hsl(var(--muted))",
          foreground: "hsl(var(--muted-foreground))",
        },
        accent: {
          DEFAULT: "hsl(var(--accent))",
          foreground: "hsl(var(--accent-foreground))",
        },
        destructive: {
          DEFAULT: "hsl(var(--destructive))",
          foreground: "hsl(var(--destructive-foreground))",
        },
        // Couleurs de marque (cahier des charges)
        abyss: "#0B1220",
        signal: "hsl(var(--signal))", // bleu #2563EB
        cyan: "hsl(var(--cyan))", // #06B6D4
        success: "hsl(var(--success))", // #16A34A
        warning: "hsl(var(--warning))", // #F59E0B
        // Identité visuelle des modèles
        model: {
          gpt: "hsl(var(--model-gpt))",
          claude: "hsl(var(--model-claude))",
          deepseek: "hsl(var(--model-deepseek))",
          stats: "hsl(var(--model-stats))",
        },
        outcome: {
          home: "hsl(var(--outcome-home))",
          draw: "hsl(var(--outcome-draw))",
          away: "hsl(var(--outcome-away))",
        },
        sidebar: {
          DEFAULT: "hsl(var(--sidebar))",
          border: "hsl(var(--sidebar-border))",
          active: "hsl(var(--sidebar-active))",
        },
      },
      borderRadius: {
        // Hiérarchie : panneaux > éléments internes > puces
        panel: "16px",
        lg: "12px",
        md: "8px",
        sm: "6px",
      },
      keyframes: {
        "bar-grow": {
          from: { transform: "scaleX(0)" },
          to: { transform: "scaleX(1)" },
        },
        "bar-rise": {
          from: { transform: "scaleY(0)", opacity: "0" },
          to: { transform: "scaleY(1)", opacity: "1" },
        },
        shimmer: {
          "100%": { transform: "translateX(100%)" },
        },
      },
      animation: {
        "bar-grow": "bar-grow 700ms cubic-bezier(0.22, 1, 0.36, 1) both",
        "bar-rise": "bar-rise 900ms cubic-bezier(0.22, 1, 0.36, 1) both",
        shimmer: "shimmer 1.6s infinite",
      },
    },
  },
  plugins: [animate],
} satisfies Config;
