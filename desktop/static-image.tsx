import type { ComponentProps } from "react";

type StaticImageProps = ComponentProps<"img"> & { unoptimized?: boolean };

export default function StaticImage({ src, alt, width, height, className }: StaticImageProps) {
  // The shared header uses a locally bundled PNG.
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt={alt} width={width} height={height} className={className} />;
}
