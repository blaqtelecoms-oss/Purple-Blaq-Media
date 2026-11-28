import { useState, useEffect, useCallback } from "react";
import { useNavigate } from "react-router-dom";
import { createRecord, listRecords } from "@/api/data";
import { useCrm } from "@/lib/CrmContext";
import { formatZAR, projectProgress, canAccess, canEditProjects } from "@/lib/crmConstants";
import Modal from "@/components/crm/Modal";
import ProjectFormFields, { emptyProjectForm, projectPayload, validateProjectForm } from "@/components/crm/ProjectForm";
import { SignedImage } from "@/components/crm/SignedFile";

const HERO_BG = "/assets/media/51eafadb2_generated_b34084e8.jpg";

export default function Projects() {
  const { member } = useCrm();
  const navigate = useNavigate();
  const [projects, setProjects] = useState(null);
  const [clients, setClients] = useState([]);
  const [filter, setFilter] = useState("All");
  const [showAddKind, setShowAddKind] = useState(false);
  const [showAddForm, setShowAddForm] = useState(false);
  const [addKind, setAddKind] = useState("client");
  const [form, setForm] = useState({});
  const [errors, setErrors] = useState({});
  const [loadError, setLoadError] = useState("");
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      const [p, c] = await Promise.all([
        listRecords("projects"),
        listRecords("clients"),
      ]);
      setProjects(p);
      setClients(c);
      setLoadError("");
    } catch (error) {
      setProjects([]);
      setLoadError(error.message || "Could not load projects.");
    }
  }, []);

  useEffect(() => {
    if (!member) return;
    if (!canAccess(member.role, "projects")) {
      navigate("/admin", { replace: true });
      return;
    }
    load();
  }, [member, navigate, load]);

  const canEdit = canEditProjects(member?.role);

  const startAdd = (kind) => {
    setAddKind(kind);
    setForm(emptyProjectForm());
    setShowAddKind(false);
    setShowAddForm(true);
  };

  const validate = () => {
    const er = validateProjectForm(form, addKind);
    setErrors(er);
    return Object.keys(er).length === 0;
  };

  const handleSave = async () => {
    if (!validate()) return;
    setSaving(true);
    try {
      await createRecord("projects", {
        ...projectPayload(form, addKind),
        spent: 0,
      });
      setShowAddForm(false);
      await load();
    } catch (err) {
      setErrors((e) => ({ ...e, submit: err.message }));
    } finally {
      setSaving(false);
    }
  };

  if (projects === null) return <div className="crm-loading"><div className="crm-spinner" /></div>;

  const filtered = projects.filter((p) => filter === "All" || (filter === "Client" ? p.kind === "client" : p.kind === "internal"));

  return (
    <>
      <div className="pbp-hero">
        <img className="pbp-hero__bg" src={HERO_BG} alt="" />
        <div className="pbp-hero__scr" />
        <div className="pbp-hero__in">
          <h1 className="pbp-h1">Project <em>management</em></h1>
          {canEdit && (
            <button className="pbp-btn" onClick={() => setShowAddKind(true)}>+ Add project</button>
          )}
        </div>
      </div>

      <div className="pbp-chips">
        {["All", "Client", "Internal"].map((x) => (
          <button key={x} className={`pbp-chip ${filter === x ? "on" : ""}`} onClick={() => setFilter(x)}>
            {x}
          </button>
        ))}
      </div>
      {loadError && <p role="alert" className="crm-field-err">{loadError}</p>}

      {filtered.length === 0 ? (
        <div className="pbp-empty">No projects yet, add your first project.</div>
      ) : (
        <div className="pbp-grid">
          {filtered.map((p, i) => (
            <div
              key={p.id}
              className="pbp-card"
              style={{ animationDelay: `${0.3 + i * 0.1}s` }}
              tabIndex={0}
              onClick={() => navigate(`/admin/projects/${p.id}`)}
              onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && navigate(`/admin/projects/${p.id}`)}
            >
              <div className="pbp-th">
                {p.image && <SignedImage fileUri={p.image} alt={p.name} className="" bucketName="project-images" fallbackBucketName="crm-files" />}
              </div>
              <div className="pbp-pills">
                <span className="pbp-pill">{p.type}</span>
                <span className="pbp-pill pbp-pill--in">{p.kind === "client" ? "Client" : "Internal"}</span>
              </div>
              <b>{p.name}</b>
              <p className="pbp-one">{p.description || "—"}</p>
              {(p.platform || p.workspace_name || p.app_url || p.workspace_url) && (
                <div className="pbp-pills">
                  {p.platform && <span className="pbp-pill">{p.platform}</span>}
                  {p.workspace_name && <span className="pbp-pill">{p.workspace_name}</span>}
                  {(p.app_url || p.workspace_url) && (
                    <a
                      href={p.app_url || p.workspace_url}
                      target="_blank"
                      rel="noreferrer"
                      onClick={(e) => e.stopPropagation()}
                      className="pbp-pill pbp-pill--lk"
                    >
                      Open app ↗
                    </a>
                  )}
                </div>
              )}
              <div className="pbp-sep">
                <div className="pbp-row">
                  <span>{projectProgress(p)}% complete</span>
                  <span>{formatZAR(p.budget)}</span>
                </div>
                <div className="pbp-prog">
                  <i style={{ width: projectProgress(p) + "%" }} />
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {showAddKind && (
        <Modal title="New project" onClose={() => setShowAddKind(false)} onSave={() => {}} saveLabel="">
          <p style={{ color: "var(--mut)", margin: "0 0 14px" }}>Who is this project for?</p>
          <div className="crm-ch">
            <button type="button" onClick={() => startAdd("client")}>Client project</button>
            <button type="button" onClick={() => startAdd("internal")}>Internal project</button>
          </div>
        </Modal>
      )}

      {showAddForm && (
        <Modal title={addKind === "client" ? "Client project" : "Internal project"} onClose={() => setShowAddForm(false)} onSave={handleSave} saving={saving}>
          <ProjectFormFields form={form} setForm={setForm} errors={errors} kind={addKind} clients={clients} />
          {errors.submit && <span className="crm-field-err">{errors.submit}</span>}
        </Modal>
      )}
    </>
  );
}