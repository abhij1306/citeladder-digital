import { GeistMono } from "geist/font/mono";
import { GeistSans } from "geist/font/sans";
import localFont from "next/font/local";

const instrumentSans = localFont({
  src: "./fonts/InstrumentSans-Regular.woff2",
  weight: "400",
  display: "swap",
  variable: "--font-instrument-sans",
});

export const fontVariables = [GeistSans.variable, GeistMono.variable, instrumentSans.variable].join(" ");
