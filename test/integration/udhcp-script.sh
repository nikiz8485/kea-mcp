#!/bin/sh
case "$1" in
  bound|renew)
    echo "client: ${interface} -> ${ip}/${subnet}"
    ;;
esac
exit 0
