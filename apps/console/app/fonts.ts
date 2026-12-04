import { GeistMono } from "geist/font/mono";
import { GeistSans } from "geist/font/sans";
import localFont from "next/font/local";

const calSans = localFont({
  src: "./fonts/CalSans-Regular.woff2",
  weight: "400",
  display: "swap",
  variable: "--font-cal-sans",
});

export const fontVariables = [GeistSans.variable, GeistMono.variable, calSans.variable].join(" ");
