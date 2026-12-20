{
  description = "FMCG Indonesia analytics: local desktop + read-only serverless MCP";

  inputs = {
    nixpkgs.url = "github:nixos/nixpkgs/nixos-unstable";
  };

  outputs = {nixpkgs, ...}: let
    systems = [
      "x86_64-linux"
      "aarch64-linux"
    ];
    forAllSystems = f: nixpkgs.lib.genAttrs systems (system: f nixpkgs.legacyPackages.${system});
  in {
    devShells = forAllSystems (pkgs: {
      default = pkgs.mkShell {
        packages = with pkgs; [
          rustc
          cargo
          rust-analyzer
          clippy
          rustfmt
          nodejs
          uv
          duckdb
          pkg-config
          xz
        ];

        buildInputs = with pkgs; [
          openssl
          glib
          gtk3
          webkitgtk_4_1
          libsoup_3
          librsvg
          gdk-pixbuf
          cairo
          pango
          atk
        ];

        shellHook = ''
          export CARGO_HOME="$PWD/.direnv/cargo"
          export RUST_SRC_PATH="${pkgs.rustPlatform.rustLibSrc}"
          export UV_PYTHON_INSTALL_DIR="$PWD/.direnv/uv-python"
          export LD_LIBRARY_PATH="${pkgs.xz.out}/lib''${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
          mkdir -p "$CARGO_HOME"
          echo "[Open FMCG Dev Environment]"
          echo "  - Rust:    $(rustc --version 2>/dev/null || echo 'ready')"
          echo "  - Node:    $(node --version 2>/dev/null || echo 'ready')"
          echo "  - uv:      $(uv --version 2>/dev/null || echo 'ready')"
          echo "  - DuckDB:  $(duckdb --version 2>/dev/null || echo 'ready')"
        '';
      };
    });
  };
}
