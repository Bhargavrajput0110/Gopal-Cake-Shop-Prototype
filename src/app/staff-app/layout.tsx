import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Gopal Staff App",
  description: "Dedicated Staff Portal for Gopal Cake Shop — POS, Orders, Kitchen, Delivery & Inventory.",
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

export default function StaffAppLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}

