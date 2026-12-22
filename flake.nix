{
  inputs = {
    nixpkgs = {
      url = "https://channels.nixos.org/nixos-unstable/nixexprs.tar.zst";
    };
  };

  outputs =
    {
      self,
      nixpkgs,
    }:
    let
      languages = with pkgs; [
        vscode-json-languageserver
        typescript-language-server
        gopls
        go
        ruff
        prettier
        # eslint
        basedpyright
      ];
      system = "x86_64-linux";
      pkgs = import nixpkgs { inherit system; };
      libs = with pkgs; [
        webkitgtk_4_1
        gtk3
        glib
        libsoup_3
        openssl
        librsvg
        cairo
        pango
        gdk-pixbuf
        atk
        harfbuzz
        glib-networking
      ];
      tools =
        with pkgs;
        [
          pkg-config
          rustc
          cargo
          cargo-tauri
          nodejs
          ruff
          gobject-introspection
        ]
        ++ languages;
      env = ''
        export LD_LIBRARY_PATH="${pkgs.lib.makeLibraryPath libs}:$LD_LIBRARY_PATH"
        export XDG_DATA_DIRS="${pkgs.gsettings-desktop-schemas}/share/gsettings-schemas/${pkgs.gsettings-desktop-schemas.name}:${pkgs.gtk3}/share/gsettings-schemas/${pkgs.gtk3.name}:$XDG_DATA_DIRS"
        export GIO_MODULE_DIR="${pkgs.glib-networking}/lib/gio/modules/"
        # Blank window workaround for NVIDIA + Wayland
        export __NV_DISABLE_EXPLICIT_SYNC=1
        # Without these WebKit loads no GPU driver and draws every frame on the CPU.
        export __EGL_VENDOR_LIBRARY_DIRS=/run/opengl-driver/share/glvnd/egl_vendor.d
        export GBM_BACKENDS_PATH=/run/opengl-driver/lib/gbm
        export LD_LIBRARY_PATH="$LD_LIBRARY_PATH:/run/opengl-driver/lib"
      '';

      void-editor = pkgs.rustPlatform.buildRustPackage (finalAttrs: {
        pname = "void-editor";
        version = "0.1.0";

        src = pkgs.lib.cleanSourceWith {
          src = ./.;
          filter =
            path: _type:
            !(builtins.elem (baseNameOf path) [
              "node_modules"
              "dist"
              "target"
              ".git"
              "result"
            ]);
        };

        cargoRoot = "src-tauri";
        buildAndTestSubdir = finalAttrs.cargoRoot;
        cargoLock = {
          lockFile = ./src-tauri/Cargo.lock;
        };

        npmDeps = pkgs.fetchNpmDeps {
          name = "${finalAttrs.pname}-${finalAttrs.version}-npm-deps";
          inherit (finalAttrs) src;
          hash = "sha256-h00VbzF7L8CGcsEpUJAVfaKqBfVFkUFQ5APGHvuOW6M=";
        };

        nativeBuildInputs = with pkgs; [
          cargo-tauri.hook
          nodejs
          npmHooks.npmConfigHook
          pkg-config
          wrapGAppsHook3
        ];
        buildInputs = libs;

        doCheck = false;

        # Language server, formatter, the NVIDIA + Wayland blank-window workaround and the system GPU driver.
        preFixup = ''
          gappsWrapperArgs+=(
            --prefix PATH : ${pkgs.lib.makeBinPath languages}
            --set __NV_DISABLE_EXPLICIT_SYNC 1
            --set __EGL_VENDOR_LIBRARY_DIRS /run/opengl-driver/share/glvnd/egl_vendor.d
            --set GBM_BACKENDS_PATH /run/opengl-driver/lib/gbm
            --suffix LD_LIBRARY_PATH : /run/opengl-driver/lib
          )
        '';

        meta = {
          description = "Void editor: Tauri + CodeMirror";
          mainProgram = "void-editor";
        };
      });
    in
    {
      packages.${system}.default = void-editor;
      apps.${system}.default = {
        type = "app";
        program = "${void-editor}/bin/void-editor";
      };
      devShells.${system}.default = pkgs.mkShell {
        nativeBuildInputs = tools;
        buildInputs = libs;
        shellHook = env;
      };
    };
}
