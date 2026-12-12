import { PageTitle } from "@/components/minia/PageTitle";
import { PostForm } from "../PostForm";
import { type StaffSurface, sectionPath } from "@/lib/staff-surface";

type Props = {
  surface: StaffSurface;
};

export function NewPostScreen({ surface }: Props) {
  return (
    <>
      <PageTitle
        title="Write a post"
        breadcrumb={[{ label: "Blog", href: sectionPath(surface, "/blog") }, { label: "New" }]}
      />

      <div className="row mb-3">
        <div className="col-xl-9">
          <p className="text-muted">
            The web address is made from the title and then fixed, so a published post never moves.
          </p>
          <PostForm surface={surface} postId={null} />
        </div>
      </div>
    </>
  );
}
