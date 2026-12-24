import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "www.google.com",
        pathname: "/s2/favicons/**",
      },
    ],
  },
  // The site also answers at terminal.always-scheming.fyi, where the same
  // person counts as someone else and is signed out. Send pages to .com. API
  // calls stay: programs drop their key when they follow a redirect to another
  // host. Temporary, so browsers do not remember it if it has to be undone.
  async redirects() {
    return [
      {
        source: "/:path((?!api/).*)",
        has: [{ type: "host", value: "terminal.always-scheming.fyi" }],
        destination: "https://terminal.always-scheming.com/:path",
        permanent: false,
      },
    ];
  },
  // Force no caching for all pages during active development
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Cache-Control", value: "no-store, must-revalidate" },
          { key: "Pragma", value: "no-cache" },
        ],
      },
    ];
  },
};

export default nextConfig;
