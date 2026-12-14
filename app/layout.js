import "./globals.css";

export const metadata = {
  title: "Atlas Chat",
  description: "A clean API-backed chat interface",
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
