import { useEffect, useState } from "react";
import { keepAnswer, lastAnswer } from "../answers";
import { api, failed, type MachineView } from "../api";

/** The graphics card the local models run on, as its box says it: "RTX 5060, 8 GB". Null until it is known, or where none is. */
export function useCard(): string | null {
  const [gpu, setGpu] = useState<MachineView["gpu"]>(() => lastAnswer("card"));
  useEffect(() => {
    let live = true;
    void api.machine().then((result) => {
      if (failed(result)) return;
      keepAnswer("card", result.gpu, true);
      if (live) setGpu(result.gpu);
    });
    return () => {
      live = false;
    };
  }, []);
  if (!gpu) return null;
  const name = gpu.name.replace(/^NVIDIA (GeForce )?/, "").replace(/ (Laptop )?GPU$/, "");
  return `${name}, ${Math.round(gpu.totalMb / 1024)} GB`;
}
