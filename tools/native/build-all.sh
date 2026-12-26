#!/bin/sh
# Builds the command-line tool as one program for every system, on one Linux machine (DECISIONS 60).
#   sh tools/native/build-all.sh <folder for the programs>
# Needs Node, Rust (rustup), and: pip install ziglang==0.17.1 cargo-zigbuild==0.25.1
set -eu
out=$(mkdir -p "$1" && cd "$1" && pwd)
cd "$(dirname "$0")/../.."
node tools/build.mjs
node tools/build.mjs --cli
cd tools/native
target=${CARGO_TARGET_DIR:-target}
build() {
  rustup target add "$1" > /dev/null 2>&1
  cargo zigbuild --release --locked --quiet --target "$1"
  cp -f "$target/$1/release/planfile$3" "$out/planfile-$2$3"
  chmod 755 "$out/planfile-$2$3"
}
build x86_64-unknown-linux-musl linux-x64 ''
build aarch64-unknown-linux-musl linux-arm64 ''
build x86_64-pc-windows-gnu windows-x64 .exe
build x86_64-apple-darwin macos-x64 ''
build aarch64-apple-darwin macos-arm64 ''
ls -l "$out"
