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
      pkgs = import nixpkgs {
        system = "x86_64-linux";
      };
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
    in
    {
      devShells = {
        x86_64-linux = {
          default = pkgs.mkShell {
            nativeBuildInputs = with pkgs; [
              pkg-config
              gopls
              go
              rustc
              cargo
              cargo-tauri
              nodejs
              ruff
              gobject-introspection
            ];
            buildInputs = libs;

            shellHook = ''
              export LD_LIBRARY_PATH="${pkgs.lib.makeLibraryPath libs}:$LD_LIBRARY_PATH"
              export XDG_DATA_DIRS="${pkgs.gsettings-desktop-schemas}/share/gsettings-schemas/${pkgs.gsettings-desktop-schemas.name}:${pkgs.gtk3}/share/gsettings-schemas/${pkgs.gtk3.name}:$XDG_DATA_DIRS"
              export GIO_MODULE_DIR="${pkgs.glib-networking}/lib/gio/modules/"
              # Blank window workaround for NVIDIA + Wayland
              export WEBKIT_DISABLE_DMABUF_RENDERER=1
            '';
          };
        };
      };
    };
}
