#!/usr/bin/env bash
# OpenDex installer for macOS / Linux
# Usage: curl -fsSL https://raw.githubusercontent.com/nimation12-glitch/OpenDex/main/install.sh | bash
set -e
REPO="nimation12-glitch/OpenDex"
INSTALL_DIR="$HOME/.opendex"

echo ""
echo "  OPENDEX  macOS / Linux installer"
echo ""

# 1. Bun
if command -v bun >/dev/null 2>&1; then
  echo "  bun found: $(command -v bun)"
else
  echo "  Installing bun..."
  curl -fsSL https://bun.sh/install | bash
  export PATH="$HOME/.bun/bin:$PATH"
  if ! command -v bun >/dev/null 2>&1; then
    echo "  Bun install failed. Install manually: https://bun.sh" >&2
    exit 1
  fi
fi

# 2. Clone / update repo
if [ -d "$INSTALL_DIR/.git" ]; then
  echo "  Updating OpenDex..."
  git -C "$INSTALL_DIR" pull --quiet
else
  echo "  Cloning OpenDex to $INSTALL_DIR..."
  rm -rf "$INSTALL_DIR"
  git clone --quiet "https://github.com/$REPO.git" "$INSTALL_DIR"
fi

# 3. Dependencies
cd "$INSTALL_DIR"
echo "  Installing dependencies..."
bun install --quiet

# 4. Global `opendex` command
BIN_DIR="$HOME/.local/bin"
mkdir -p "$BIN_DIR"
cat > "$BIN_DIR/opendex" <<EOF
#!/usr/bin/env bash
exec "$HOME/.bun/bin/bun" run "$INSTALL_DIR/index.tsx" "\$@"
EOF
chmod +x "$BIN_DIR/opendex"
case ":$PATH:" in
  *":$BIN_DIR:"*) ;;
  *) echo '  export PATH="$HOME/.local/bin:$PATH"' >> "$HOME/.profile" 2>/dev/null || true ;;
esac

echo ""
echo "  Done! Open a NEW terminal and run:  opendex setup"
echo ""
