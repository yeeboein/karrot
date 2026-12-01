#!/bin/sh
# Builds an unsigned IPA. Run on a Mac with Xcode and XcodeGen: sh ios/build.sh core   (or: tor)
set -eu
cd "$(dirname "$0")"
variant="${1:-core}"

xcodegen generate --spec "project-$variant.yml"
xcodebuild -project Karrot.xcodeproj -scheme Karrot -configuration Release \
  -sdk iphoneos -destination 'generic/platform=iOS' -derivedDataPath build \
  CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO CODE_SIGN_IDENTITY="" ONLY_ACTIVE_ARCH=NO build

app="build/Build/Products/Release-iphoneos/Karrot.app"
test -d "$app"
rm -rf Payload "Karrot-$variant.ipa"
mkdir Payload
cp -R "$app" Payload/
zip -qry "Karrot-$variant.ipa" Payload
rm -rf Payload
ls -la "Karrot-$variant.ipa"
