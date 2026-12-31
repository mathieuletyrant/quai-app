"""Check the exact version and build marked by maintainers against Apple."""
import datetime as dt
import json
import os
import re
import subprocess
from functools import lru_cache

from discord_match import labels

APP = "6836390669"
ASC = "https://api.appstoreconnect.apple.com/v1"


def jwt():
    # Node's built-in crypto emits the raw ES256 signature required by Apple.
    script = """
    const {sign} = require('node:crypto');
    const enc = x => Buffer.from(JSON.stringify(x)).toString('base64url');
    const now = Math.floor(Date.now()/1000);
    const header = enc({alg:'ES256',kid:process.env.KEY_ID,typ:'JWT'});
    const payload = enc({iss:process.env.ISSUER,iat:now,exp:now+900,aud:'appstoreconnect-v1'});
    const data = header+'.'+payload;
    const sig = sign('sha256',Buffer.from(data),{key:process.env.KEY,dsaEncoding:'ieee-p1363'});
    process.stdout.write(data+'.'+sig.toString('base64url'));
    """
    env = dict(PATH=os.environ["PATH"], KEY=os.environ["QUAI_ASC_PRIVATE_KEY"],
               KEY_ID=os.environ["QUAI_ASC_KEY_ID"], ISSUER=os.environ["QUAI_ASC_ISSUER"])
    return subprocess.run(["node", "-e", script], env=env, capture_output=True,
                          text=True, timeout=10, check=True).stdout


@lru_cache(maxsize=1)
def token():
    return jwt()


@lru_cache(maxsize=None)
def apple(path):
    import urllib.request
    from discord_issues import NoRedirect
    req = urllib.request.Request(ASC + path, headers={"Authorization": "Bearer " + token()})
    with urllib.request.build_opener(NoRedirect()).open(req, timeout=20) as res:
        return json.load(res)["data"]


def verified(version, build):
    records = apple(f"/apps/{APP}/appStoreVersions?filter[platform]=IOS&limit=50")
    for record in records:
        attr = record["attributes"]
        if (attr["versionString"] == version
                and attr["appStoreState"] in ("READY_FOR_SALE", "READY_FOR_DISTRIBUTION")):
            current = apple(f"/appStoreVersions/{record['id']}/build")
            if current and current["attributes"]["version"] == build:
                return "App Store"
    groups = apple(f"/apps/{APP}/betaGroups?limit=100")
    for group in groups:
        a = group["attributes"]
        if a["isInternalGroup"] or not a["publicLinkEnabled"] or a.get("publicLinkId") != "RpYX68mQ":
            continue
        for item in apple(f"/betaGroups/{group['id']}/builds?limit=100"):
            b = item["attributes"]
            if (b["version"] != build or b["processingState"] != "VALID" or b["expired"]
                    or dt.datetime.fromisoformat(b["expirationDate"]) <= dt.datetime.now(dt.timezone.utc)):
                continue
            path = f"/builds/{item['id']}"
            detail = apple(path + "/buildBetaDetail")["attributes"]
            release = apple(path + "/preReleaseVersion")["attributes"]
            if (detail["externalBuildState"] == "IN_BETA_TESTING"
                    and release["version"] == version and release["platform"] == "IOS"):
                return "TestFlight"
    return None


def availability(issue):
    if (issue["state"] != "closed" or issue.get("state_reason") != "completed"
            or os.getenv("QUAI_DISCORD_DELIVERY") != "yes"):
        return ""
    # Exact maintainer attestation, never infer inclusion from an issue close or a tag.
    builds = [m.groups() for label in labels(issue)
              if (m := re.fullmatch(r"quai: (\d+\.\d+(?:\.\d+)?) \((\d+)\)", label))]
    if len(builds) != 1:
        return ""
    version, build = builds[0]
    channel = verified(version, build)
    return f"{channel} · Quai {version} ({build})" if channel else ""
