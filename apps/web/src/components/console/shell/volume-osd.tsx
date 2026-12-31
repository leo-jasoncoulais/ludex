import { Volume2, VolumeX } from "lucide-react";
import { volumeOsdLabel, type VolumeOsd as VolumeOsdState } from "@/lib/volume-osd";

/** The volume read-out a media key brings up; it fades on its own. */
export function VolumeOsd({ osd }: { osd: VolumeOsdState | null }) {
  if (!osd) return null;
  return (
    <div className="cx-osd" role="status" data-testid="volume-osd">
      {osd.muted ? <VolumeX aria-hidden="true" /> : <Volume2 aria-hidden="true" />}
      <span className="cx-meter" data-size="md">
        <span className="cx-meter-fill" style={{ transform: `scaleX(${osd.muted ? 0 : osd.percent / 100})` }} />
      </span>
      <span className="cx-osd-label">{volumeOsdLabel(osd)}</span>
    </div>
  );
}
