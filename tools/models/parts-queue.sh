#!/bin/sh
# Run the VANGUARD part jobs one after another on the local Hunyuan Studio (High preset: octree 512, 50 steps).
#   sh tools/models/parts-queue.sh <part>:<faces>:<tex> ...
# Each part reads art/concepts/parts/<part>.jpg and writes ~/Hunyuan3D-2/outputs/pv_part_<part>/.
for spec in "$@"; do
  p=${spec%%:*}; rest=${spec#*:}; f=${rest%%:*}; t=${rest#*:}
  # wait for the studio to be free (another queue may be running)
  while curl -s http://127.0.0.1:7860/api/local | grep -q '"busy":true'; do sleep 10; done
  start=$(date +%s)
  node tools/models/hunyuan-job.mjs "part_$p" "art/concepts/parts/$p.jpg" --faces "$f" --tex "$t" --octree 512 --seed 1234 || exit 1
  echo "PART $p done in $(( $(date +%s) - start )) s"
done
