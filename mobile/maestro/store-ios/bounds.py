# Prints the centre and size of the first element whose label matches the regex, from `maestro hierarchy`.
import json, re, sys
pattern = re.compile(sys.argv[1])
def walk(n):
    a = n.get("attributes", {})
    t = a.get("accessibilityText") or a.get("text") or ""
    b = a.get("bounds")
    if b and pattern.fullmatch(t):
        x1, y1, x2, y2 = map(int, re.findall(r"-?\d+", b))
        print((x1 + x2) // 2, (y1 + y2) // 2, x2 - x1, y2 - y1)
        sys.exit(0)
    for c in n.get("children", []):
        walk(c)
walk(json.load(sys.stdin))
sys.exit(1)
