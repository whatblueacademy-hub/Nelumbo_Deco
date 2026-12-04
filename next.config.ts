import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  outputFileTracingIncludes: {
    "/": ["./app/store.html", "./app/empty.html"],
    "/admin": ["./lib/ui/admin.html"],
    "/admin/vista-previa": ["./app/store.html", "./app/empty.html"],
    "/admin/assets/[file]": ["./lib/ui/admin.js", "./lib/ui/admin-styles.txt", "./lib/ui/auth.js"],
  },
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
          { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
        ],
      },
    ];
  },
};

export default nextConfig;
