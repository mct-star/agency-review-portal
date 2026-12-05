/**
 * A hand-written stand-in for the shape of LinkedIn's signed-out post page: several
 * posts on one page, each article carrying its activity URN and attributed (share
 * or ugcPost) URN on the same tag, tags spread over several lines, and the
 * activity URN repeated in other places. Not real page HTML.
 */
export const TARGET_ACTIVITY = "7524755431408259072";
export const TARGET_SHARE = "urn:li:share:7524755430531715073";

const article = (activity: string, attributed: string, actor: string) => `
    <article class="relative px-2 pb-0
        container-lined
        main-feed-activity-card" data-activity-urn="urn:li:activity:${activity}" data-featured-activity-urn="urn:li:activity:${activity}" data-attributed-urn="${attributed}">
<!---->
      <div class="share-update-card__actor">
        <a href="${actor}?trk=public_post_feed-actor-image" class="relative" data-tracking-control-name="public_post_feed-actor-image">image</a>
        <a class="text-sm link-styled" href="${actor}?trk=public_post_feed-actor-name" data-tracking-control-name="public_post_feed-actor-name" aria-label="View profile">name</a>
      </div>
      <button data-semaphore-content-urn="urn:li:activity:${activity}" data-item-type="semaphore">report</button>
      <button data-semaphore-content-urn="urn:li:comment:(urn:li:activity:${activity},7000000000000000001)">report</button>
    </article>`;

export const PAGE_WITH_SEVERAL_POSTS = `<!DOCTYPE html><html><body>
  ${article("7400000000000000001", "urn:li:share:7400000000000000002", "https://uk.linkedin.com/in/someone-else-1a2b3c")}
  ${article(TARGET_ACTIVITY, TARGET_SHARE, "https://uk.linkedin.com/in/michael-colling-tuck-48529020")}
  ${article("7500000000000000003", "urn:li:ugcPost:7500000000000000004", "https://www.linkedin.com/company/some-page")}
</body></html>`;

export const PAGE_WITH_UGCPOST = `<html><body>${article("7600000000000000005", "urn:li:ugcPost:7600000000000000006", "https://www.linkedin.com/company/agency-bristol")}</body></html>`;

/** A page that mentions the activity but pairs it with nothing, and other posts that do carry pairs. */
export const PAGE_WITHOUT_THE_PAIR = `<html><body>
  ${article("7400000000000000001", "urn:li:share:7400000000000000002", "https://uk.linkedin.com/in/someone-else-1a2b3c")}
  <button data-semaphore-content-urn="urn:li:activity:${TARGET_ACTIVITY}">report</button>
</body></html>`;
