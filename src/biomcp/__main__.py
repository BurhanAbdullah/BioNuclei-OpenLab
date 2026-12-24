import sys

from bioimagingmcp.cli import main

print("note: 'python -m biomcp' is now 'bioimagingmcp' (or 'python -m bioimagingmcp').", file=sys.stderr)
raise SystemExit(main(prog="python -m biomcp"))
