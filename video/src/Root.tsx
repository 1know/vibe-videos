import React from "react";
import { Composition } from "remotion";
import { VibeVideoDemo } from "./VibeVideoDemo";
import timeline from "./timeline.json";

export const RemotionRoot: React.FC = () => {
  return (
    <Composition
      id="VibeVideoDemo"
      component={VibeVideoDemo}
      durationInFrames={timeline.totalFrames}
      fps={timeline.fps}
      width={timeline.width}
      height={timeline.height}
    />
  );
};
