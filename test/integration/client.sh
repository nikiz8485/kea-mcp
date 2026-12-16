#!/bin/sh
set -u

# Wait until both Docker network interfaces are present.
i=0
while [ "$i" -lt 20 ]; do
  count=$(ls /sys/class/net | grep -vc '^lo$' || true)
  if [ "${count:-0}" -ge 2 ]; then
    break
  fi
  i=$((i + 1))
  sleep 1
done

for iface in $(ls /sys/class/net | grep -v '^lo$'); do
  echo "client: requesting lease on ${iface}"
  udhcpc -i "${iface}" -n -q -t 5 -T 2 -s /udhcp-script.sh || \
    echo "client: no lease on ${iface}"
done

# Keep the container alive so the lease stays active during fixture capture.
sleep 600
