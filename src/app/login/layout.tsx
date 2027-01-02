import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Gopal Staff Login",
  description: "Staff PIN Login — Gopal Cake Shop.",
  manifest: "/staff-manifest.json",
  robots: {
    index: false,
    follow: false,
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "Gopal Staff",
  },
};

export default function LoginLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}

